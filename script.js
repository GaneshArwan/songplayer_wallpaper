'use strict';

/* ==========================================================================
   Structured Client Error Logger & Global Handlers
   ========================================================================== */
const MAX_ERROR_LOG_ENTRIES = 60;
const ERROR_LOG_STORAGE_KEY = 'songplayer_error_log_v1';
const appErrorLog = [];

function sanitizeErrorMessage(val) {
    let str = '';
    try {
        str = val && typeof val === 'object' && typeof val.message === 'string'
            ? val.message
            : String(val == null ? '' : val);
    } catch {
        str = 'Unknown error';
    }
    return str
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/[A-Za-z]:\\Users\\[^\\/\s]+/gi, '<USER_DIR>')
        .replace(/\/Users\/[^/\s]+/gi, '<USER_DIR>')
        .replace(/(token|key|secret)=[^&\s]+/gi, '$1=<REDACTED>')
        .trim()
        .slice(0, 240);
}

function recordAppError(scope, err, meta = null, level = 'error') {
    const entry = {
        ts: new Date().toISOString(),
        level: level === 'warn' ? 'warn' : 'error',
        scope: String(scope || 'app').slice(0, 40),
        name: (err && typeof err === 'object' && err.name) ? String(err.name).slice(0, 40) : '',
        code: (err && typeof err === 'object' && err.code != null) ? String(err.code).slice(0, 32) : '',
        message: sanitizeErrorMessage(err),
        meta: meta && typeof meta === 'object' ? { ...meta } : null
    };
    appErrorLog.push(entry);
    if (appErrorLog.length > MAX_ERROR_LOG_ENTRIES) {
        appErrorLog.splice(0, appErrorLog.length - MAX_ERROR_LOG_ENTRIES);
    }
    try {
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(ERROR_LOG_STORAGE_KEY, JSON.stringify(appErrorLog));
        }
    } catch {}
    if (entry.level === 'warn') {
        console.warn('[SongPlayer:' + entry.scope + ']', entry.message, entry.meta || '');
    } else {
        console.error('[SongPlayer:' + entry.scope + ']', entry.message, entry.meta || '');
    }
    return entry;
}

if (typeof window !== 'undefined') {
    window.getSongPlayerErrorLog = () => appErrorLog.map((e) => ({ ...e }));
    window.clearSongPlayerErrorLog = () => {
        appErrorLog.length = 0;
        try {
            if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(ERROR_LOG_STORAGE_KEY);
        } catch {}
    };
    window.addEventListener('error', (ev) => {
        const src = ev && ev.filename ? String(ev.filename).split(/[\\/]/).pop().slice(0, 48) : '';
        recordAppError('window.error', (ev && (ev.error || ev.message)) || 'Script error', {
            source: src,
            line: (ev && ev.lineno) || 0,
            col: (ev && ev.colno) || 0
        });
    });
    window.addEventListener('unhandledrejection', (ev) => {
        recordAppError('unhandledrejection', ev ? ev.reason : 'Unhandled rejection');
    });
}

/* ==========================================================================
   Hoisted Host IPC & Early Lifecycle Buffering
   ========================================================================== */
const maxVolumeScale = 0.25;
let currentVolume = 0.5;
let isMuted = false;
let isAppInitialized = false;
let isWePaused = false;
let isDocHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;
let isWallpaperPaused = isWePaused || isDocHidden;
let pendingWeProps = null;
let pendingWeDirEvents = [];
let earlyVolumeBuffered = false;

window.pendingWeProps = null;
window.isAppInitialized = false;

window.wallpaperPropertyListener = {
    setPaused(paused) {
        try {
            isWePaused = Boolean(paused);
            if (isAppInitialized && typeof syncWallpaperPausedState === 'function') {
                syncWallpaperPausedState();
            } else {
                isWallpaperPaused = isWePaused || isDocHidden;
                if (typeof document !== 'undefined' && document.body) {
                    document.body.classList.toggle('wallpaper-paused', isWallpaperPaused);
                }
            }
        } catch (err) {
            recordAppError('we.setPaused', err);
        }
    },
    applyUserProperties(properties) {
        try {
            if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return;
            const cleanProps = typeof sanitizePlainObject === 'function'
                ? sanitizePlainObject(properties)
                : Object.assign({}, properties);

            window.lastWeProps = window.lastWeProps
                ? Object.assign(window.lastWeProps, cleanProps)
                : Object.assign({}, cleanProps);

            if (!isAppInitialized) {
                pendingWeProps = pendingWeProps
                    ? Object.assign(pendingWeProps, cleanProps)
                    : Object.assign({}, cleanProps);
                window.pendingWeProps = pendingWeProps;
                return;
            }

            if (typeof handleUserProperties === 'function') {
                handleUserProperties(cleanProps);
            }
        } catch (err) {
            recordAppError('we.applyUserProperties', err);
        }
    },
    userDirectoryFilesAddedOrChanged(propertyName, changedFiles) {
        try {
            const list = Array.isArray(changedFiles) ? [...changedFiles] : [];
            if (list.length > 0 && propertyName) {
                if (pendingWeProps && Object.prototype.hasOwnProperty.call(pendingWeProps, propertyName)) {
                    delete pendingWeProps[propertyName];
                }
                if (window.lastWeProps && Object.prototype.hasOwnProperty.call(window.lastWeProps, propertyName)) {
                    delete window.lastWeProps[propertyName];
                }
            }
            if (!isAppInitialized) {
                pendingWeDirEvents.push({ type: 'add', propertyName, files: list });
                return;
            }
            if (typeof handleWeDirectoryFiles === 'function') {
                handleWeDirectoryFiles('add', propertyName, list);
            }
        } catch (err) {
            recordAppError('we.dirAddedOrChanged', err);
        }
    },
    userDirectoryFilesRemoved(propertyName, removedFiles) {
        try {
            const list = Array.isArray(removedFiles) ? [...removedFiles] : [];
            if (!isAppInitialized) {
                pendingWeDirEvents.push({ type: 'remove', propertyName, files: list });
                return;
            }
            if (typeof handleWeDirectoryFiles === 'function') {
                handleWeDirectoryFiles('remove', propertyName, list);
            }
        } catch (err) {
            recordAppError('we.dirRemoved', err);
        }
    },
    applyGeneralProperties(properties) {
        if (!properties || typeof properties !== 'object') return;
        if (!isAppInitialized) {
            const rawVol = properties.volume;
            const v = (rawVol !== null && typeof rawVol === 'object') ? rawVol.value : rawVol;
            if (typeof v === 'number' && Number.isFinite(v)) {
                currentVolume = Math.min(Math.max(v / 100, 0), 1);
                isMuted = false;
                earlyVolumeBuffered = true;
            } else if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v.trim()))) {
                currentVolume = Math.min(Math.max(Number(v.trim()) / 100, 0), 1);
                isMuted = false;
                earlyVolumeBuffered = true;
            }
            return;
        }
        if (typeof handleGeneralProperties === 'function') {
            handleGeneralProperties(properties);
        }
    }
};

/* ==========================================================================
   DOM References
   ========================================================================== */
const audio = document.getElementById('audio-player');
const playBtn = document.getElementById('btn-play');
const prevBtn = document.getElementById('btn-prev');
const nextBtn = document.getElementById('btn-next');
const shuffleBtn = document.getElementById('btn-shuffle');
const repeatBtn = document.getElementById('btn-repeat');
const progressContainer = document.getElementById('progress-container');
const progressHoverFill = document.getElementById('progress-hover-fill');
const progressBar = document.getElementById('progress-bar');
const progressThumb = document.getElementById('progress-thumb');
const progressHoverTooltip = document.getElementById('progress-hover-tooltip');
const currentTimeEl = document.getElementById('current-time');
const totalTimeEl = document.getElementById('total-time');
const coverImg = document.getElementById('cover-img');
const coverBlur = document.getElementById('cover-blur');
const coverWrapper = document.getElementById('cover-wrapper');
const coverFallback = document.getElementById('cover-fallback');
const trackTitle = document.getElementById('track-title');
const trackArtist = document.getElementById('track-artist');

const bgContainer = document.getElementById('bg-container');
const bgLayer1 = document.getElementById('bg-layer-1');
const bgLayer2 = document.getElementById('bg-layer-2');
const bgOverlayEl = document.querySelector('.bg-overlay');
const appWrapper = document.getElementById('app-wrapper');
const mainContainer = document.querySelector('.container');
const videoContainer = document.getElementById('local-video-container');
const localVideo = document.getElementById('local-video');

const settingsBtn = document.getElementById('settings-btn');
const settingsWidget = document.getElementById('settings-widget');
const bgRadios = document.getElementsByName('bg-mode');
const volumeContainer = document.getElementById('volume-progress-container');
const volumeBar = document.getElementById('volume-bar');
const volumeThumb = document.getElementById('volume-thumb');
const muteIcon = document.getElementById('mute-icon');

const imageNavContainer = document.getElementById('image-nav-container');
const chkUseDefaultBg = document.getElementById('chk-use-default-bg');
const bgGridWrapper = document.getElementById('bg-grid-wrapper');
const bgGrid = document.getElementById('bg-grid');
const bgScrollTrack = document.getElementById('bg-scroll-track');
const bgScrollThumb = document.getElementById('bg-scroll-thumb');
const bgGridUpBtn = document.getElementById('bg-grid-up-btn');
const bgGridDownBtn = document.getElementById('bg-grid-down-btn');
const bgGridDoubleUpBtn = document.getElementById('bg-grid-double-up-btn');
const bgGridDoubleDownBtn = document.getElementById('bg-grid-double-down-btn');

const centerYCheckbox = document.getElementById('center-y-checkbox');
const mirrorLayoutCheckbox = document.getElementById('mirror-layout-checkbox');
const layoutYDownBtn = document.getElementById('layout-y-down');
const layoutYUpBtn = document.getElementById('layout-y-up');
const layoutYDisplay = document.getElementById('layout-y-display');
const layoutXDownBtn = document.getElementById('layout-x-down');
const layoutXUpBtn = document.getElementById('layout-x-up');
const layoutXDisplay = document.getElementById('layout-x-display');
const globalYDownBtn = document.getElementById('global-y-down');
const globalYUpBtn = document.getElementById('global-y-up');
const globalYDisplay = document.getElementById('global-y-display');
const globalXDownBtn = document.getElementById('global-x-down');
const globalXUpBtn = document.getElementById('global-x-up');
const globalXDisplay = document.getElementById('global-x-display');
const mvSizeDownBtn = document.getElementById('mv-size-down');
const mvSizeUpBtn = document.getElementById('mv-size-up');
const mvSizeDisplay = document.getElementById('mv-size-display');
const mvYDownBtn = document.getElementById('mv-y-down');
const mvYUpBtn = document.getElementById('mv-y-up');
const mvYDisplay = document.getElementById('mv-y-display');
const mvXDownBtn = document.getElementById('mv-x-down');
const mvXUpBtn = document.getElementById('mv-x-up');
const mvXDisplay = document.getElementById('mv-x-display');

const bgSizeDownBtn = document.getElementById('bg-size-down');
const bgSizeUpBtn = document.getElementById('bg-size-up');
const bgSizeDisplay = document.getElementById('bg-size-display');
const bgXDownBtn = document.getElementById('bg-x-down');
const bgXUpBtn = document.getElementById('bg-x-up');
const bgXDisplay = document.getElementById('bg-x-display');
const bgYDownBtn = document.getElementById('bg-y-down');
const bgYUpBtn = document.getElementById('bg-y-up');
const bgYDisplay = document.getElementById('bg-y-display');
const chkBgMouseAnim = document.getElementById('chk-bg-mouse-anim');

const chkClock24h = document.getElementById('chk-clock-24h');
const chkClockSec = document.getElementById('chk-clock-sec');
const chkClockTime = document.getElementById('chk-clock-time');
const chkClockJst = document.getElementById('chk-clock-jst');
const chkClockOrder = document.getElementById('chk-clock-order');
const chkClockLock = document.getElementById('chk-clock-lock');
const clockDateCycleBtn = document.getElementById('clock-date-cycle-btn');
const clockWeekdayBtns = document.querySelectorAll('.clock-weekday-btn[data-weekday]');
const bgAddBtn = document.getElementById('bg-add-btn');
const bgFileInput = document.getElementById('bg-file-input');
const timeDisplay = document.getElementById('time-display');
const dateDisplay = document.getElementById('date-display');
const clockWidget = document.querySelector('.clock-widget');

const playerFoldBtn = document.getElementById('player-fold-btn');
const playerWidget = document.querySelector('.player-widget');
const resetSettingsBtn = document.getElementById('reset-settings-btn');
const exportCustomBtn = document.getElementById('export-custom-btn');
const importCustomBtn = document.getElementById('import-custom-btn');
const importCustomFileInput = document.getElementById('import-custom-file-input');
const creditBtn = document.getElementById('credit-btn');
const creditModal = document.getElementById('credit-modal');
const closeCreditBtn = document.getElementById('close-credit-btn');
const creditToast = document.getElementById('credit-toast');

const playlistWidget = document.getElementById('playlist-widget');
const playlistSwitcher = document.getElementById('playlist-switcher');
const plDropdownBtn = document.getElementById('pl-dropdown-btn');
const plDropdownLabel = document.getElementById('pl-dropdown-label');
const plDropdownMenu = document.getElementById('pl-dropdown-menu');
const plDropdownList = document.getElementById('pl-dropdown-list');
const plNewTriggerBtn = document.getElementById('pl-new-trigger-btn');
const plDropdownManage = document.getElementById('pl-dropdown-manage');
const plNameInput = document.getElementById('pl-name-input');
const plKbdBtn = document.getElementById('pl-kbd-btn');
const plOsk = document.getElementById('pl-osk');
const plSaveNameBtn = document.getElementById('pl-save-name-btn');
const plCancelRenameBtn = document.getElementById('pl-cancel-rename-btn');
const plSearchInput = document.getElementById('pl-search-input');
const plSearchClearBtn = document.getElementById('pl-search-clear-btn');
const plSearchKbdBtn = document.getElementById('pl-search-kbd-btn');
const plSearchOsk = document.getElementById('pl-search-osk');
const plAddSongBtn = document.getElementById('pl-add-song-btn');
const addSongModal = document.getElementById('add-song-modal');
const addSongModalTitle = document.getElementById('add-song-modal-title');
const closeAddSongBtn = document.getElementById('close-add-song-btn');
const addSongTitleInput = document.getElementById('add-song-title');
const addSongTitleKbdBtn = document.getElementById('add-song-title-kbd-btn');
const addSongTitleOsk = document.getElementById('add-song-title-osk');
const addSongArtistInput = document.getElementById('add-song-artist');
const addSongArtistKbdBtn = document.getElementById('add-song-artist-kbd-btn');
const addSongArtistOsk = document.getElementById('add-song-artist-osk');
const addSongAudioInput = document.getElementById('add-song-audio-input');
const addSongAudioName = document.getElementById('add-song-audio-name');
const addSongAudioClearBtn = document.getElementById('add-song-audio-clear');
const addSongCoverInput = document.getElementById('add-song-cover-input');
const addSongCoverName = document.getElementById('add-song-cover-name');
const addSongCoverClearBtn = document.getElementById('add-song-cover-clear');
const addSongMvInput = document.getElementById('add-song-mv-input');
const addSongMvName = document.getElementById('add-song-mv-name');
const addSongMvClearBtn = document.getElementById('add-song-mv-clear');
const addSongDefaultBgName = document.getElementById('add-song-default-bg-name');
const addSongDefaultBgInput = document.getElementById('add-song-default-bg-input');
const addSongDefaultBgClearBtn = document.getElementById('add-song-default-bg-clear');
const addSongSrtInput = document.getElementById('add-song-srt-input');
const addSongSrtList = document.getElementById('add-song-srt-list');
const addSongSrtError = document.getElementById('add-song-srt-error');
const addSongSaveBtn = document.getElementById('add-song-save-btn');
const addSongCancelBtn = document.getElementById('add-song-cancel-btn');
const playlistItemsContainer = document.getElementById('playlist-items');
const playlistTotalTimeEl = document.getElementById('playlist-total-time');
const plRestoreSongsBtn = document.getElementById('pl-restore-songs-btn');
const bgRestoreBtn = document.getElementById('bg-restore-btn');
const confirmDeleteModal = document.getElementById('confirm-delete-modal');
const confirmDeleteTitle = document.getElementById('confirm-delete-title');
const confirmDeletePreview = document.getElementById('confirm-delete-preview');
const confirmPreviewThumb = document.getElementById('confirm-preview-thumb');
const confirmPreviewTitle = document.getElementById('confirm-preview-title');
const confirmPreviewSub = document.getElementById('confirm-preview-sub');
const confirmDeleteMsg = document.getElementById('confirm-delete-msg');
const confirmDeleteDetails = document.getElementById('confirm-delete-details');
const confirmDeleteOptionRow = document.getElementById('confirm-delete-option-row');
const confirmDeleteOptionChk = document.getElementById('confirm-delete-option-chk');
const confirmDeleteOptionLabel = document.getElementById('confirm-delete-option-label');
const confirmDeleteHint = document.getElementById('confirm-delete-hint');
const confirmDeleteYes = document.getElementById('confirm-delete-yes');
const confirmDeleteNo = document.getElementById('confirm-delete-no');
const restoreModal = document.getElementById('restore-modal');
const restoreModalTitle = document.getElementById('restore-modal-title');
const closeRestoreModalBtn = document.getElementById('close-restore-modal-btn');
const restoreItemsList = document.getElementById('restore-items-list');
const restoreAllBtn = document.getElementById('restore-all-btn');
const emptyBinBtn = document.getElementById('empty-bin-btn');
const restoreDoneBtn = document.getElementById('restore-done-btn');
const plSelectAll = document.getElementById('pl-select-all');

const visCheckbox = document.getElementById('vis-toggle-checkbox');
const visContainer = document.querySelector('.visualizer-container');
const canvas = document.getElementById('visualizer');
const ctx = canvas ? canvas.getContext('2d') : null;

const subtitleBtn = document.getElementById('subtitle-btn');
const subtitleWidget = document.getElementById('subtitle-widget');
const chkShowFurigana = document.getElementById('chk-show-furigana');
const chkKaraokeWipe = document.getElementById('chk-karaoke-wipe');
const chkSingerColors = document.getElementById('chk-singer-colors');
const chkBgSlideshow = document.getElementById('chk-bg-slideshow');
const bgSlideshowDisplay = document.getElementById('bg-slideshow-display');
const bgSlideshowEveryRow = document.getElementById('bg-slideshow-every-row');
const bgSlideshowDownBtn = document.getElementById('bg-slideshow-down');
const bgSlideshowUpBtn = document.getElementById('bg-slideshow-up');

const presetSelect = document.getElementById('preset-select');
const presetCustomSelect = document.getElementById('preset-custom-select');
const presetCustomOptions = document.getElementById('preset-custom-options');
const presetNameInput = document.getElementById('preset-name-input');
const presetKbdBtn = document.getElementById('preset-kbd-btn');
const presetOsk = document.getElementById('preset-osk');
const presetLoadBtn = document.getElementById('preset-load-btn');
const presetSaveBtn = document.getElementById('preset-save-btn');
const presetUpdateBtn = document.getElementById('preset-update-btn');
const presetDeleteBtn = document.getElementById('preset-delete-btn');

/* ==========================================================================
   Constants & Resource Guardrails
   ========================================================================== */
const STORAGE_STATE_KEY = 'wp_player_state';
const STORAGE_PLAYLISTS_KEY = 'wp_player_playlists';
const STORAGE_DURATION_KEY = 'wp_duration_cache';
const STORAGE_PRESETS_KEY = 'wp_player_presets';
const BUILTIN_PRESET_I18N_KEYS = Object.freeze({
    'Power (Recommended)': 'presetPower',
    'Efficient (Ultra Low Power)': 'presetEfficient',
    'MV Cinema': 'presetMvCinema'
});
const MAX_PLAYLISTS = 20;
const MAX_PLAYLIST_NAME_LEN = 32;
const MAX_EXTRA_BG_PROBES = 50;
const MAX_PRESETS = 50;
const MAX_CUSTOM_SONGS = 1000;
const MAX_CUSTOM_BGS = 1000;
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const MAX_MV_BYTES = 2 * 1024 * 1024 * 1024;
const CHUNKED_UPLOAD_THRESHOLD_BYTES = 2 * 1024 * 1024 * 1024;
const CHUNKED_UPLOAD_SLICE_BYTES = 16 * 1024 * 1024;
function getEffectiveMaxMvBytes() {
    return (typeof localDiskApiAvailable !== 'undefined' && localDiskApiAvailable) ? Infinity : MAX_MV_BYTES;
}
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_SRT_BYTES = 2 * 1024 * 1024;
const PL_LIMIT = 4;
const BG_EXTENSIONS = ['webp', 'png', 'jpg', 'jpeg', 'gif', 'avif', 'bmp'];
const AUDIO_EXTENSIONS = ['mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus'];
const MV_EXTENSIONS = ['webm'];
const WE_MV_EXTENSIONS = ['webm', 'ogv', 'mp4'];
const PERF_MODES = ['efficient', 'power'];
const SUB_LANGS = ['ja', 'romaji', 'en', 'ko', 'zh', 'id'];
const UI_LANGS = ['en', 'ja', 'ko', 'zh', 'id'];
const LAYOUT_BASE_MARGIN_VH = 7;

const HOTKEY_ACTIONS = Object.freeze([
    { id: 'playPause', key: ' ' },
    { id: 'prevTrack', key: ',' },
    { id: 'nextTrack', key: '.' },
    { id: 'seekBack', key: 'ArrowLeft' },
    { id: 'seekForward', key: 'ArrowRight' },
    { id: 'volumeUp', key: 'ArrowUp' },
    { id: 'volumeDown', key: 'ArrowDown' },
    { id: 'mute', key: 'm' },
    { id: 'shuffle', key: 's' },
    { id: 'repeat', key: 'r' },
    { id: 'subtitles', key: 'c' }
]);
let isLocalHotkeysEnabled = true;
const localHotkeyMap = HOTKEY_ACTIONS.reduce((acc, a) => {
    acc[a.id] = a.key;
    return acc;
}, {});

const I18N_STRINGS = Object.freeze({
    en: {
        togglePlayer: 'Toggle Player',
        settingsPresets: 'Settings & Presets',
        toggleSubtitles: 'Toggle Subtitles',
        prevTrack: 'Previous',
        playPause: 'Play / Pause',
        nextTrack: 'Next',
        shuffleOn: 'Shuffle: On',
        shuffleOff: 'Shuffle: Off',
        repeatAllTitle: 'Repeat All',
        repeatOneTitle: 'Repeat One',
        muteUnmute: 'Mute / Unmute',
        selectAll: 'Select All',
        switchPlaylists: 'Switch or Manage Playlists',
        createNewPlaylist: 'Create New Playlist',
        newPlaylist: 'New Playlist',
        newPlaylistPlaceholder: 'New playlist name...',
        renamePlaylistPlaceholder: 'Rename playlist...',
        savePlaylistNameTitle: 'Save Playlist Name',
        addPlaylistTitle: 'Add Playlist',
        saveBtn: 'Save',
        cancelBtn: 'Cancel',
        plLangJa: 'Japanese Track Titles',
        plLangRo: 'Romaji Track Titles',
        plLangEn: 'English Track Titles',
        plLangKo: 'Korean Track Titles',
        plLangZh: 'Chinese Track Titles',
        plLangId: 'Indonesian Track Titles',
        defaultPlaylistName: 'Playlist',
        renamePrefix: 'Rename ',
        deletePrefix: 'Delete ',
        presetPower: 'Power (Recommended)',
        presetEfficient: 'Efficient (Ultra Low Power)',
        presetMvCinema: 'MV Cinema',
        oskClear: 'Clear',
        oskSpace: 'Space',
        oskSave: 'Save',
        searchSongsPlaceholder: 'Search songs...',
        noMatchingSongs: 'No matching songs',
        customTrackTitle: 'Custom Audio Track',
        customTrackArtist: 'Local File',
        removeSongTitle: 'Remove Song',
        restoreSongsLabel: 'Restore',
        removeBgTitle: 'Remove Background',
        restoreBgsLabel: 'Restore BGs',
        confirmDeleteTitle: 'Confirm Removal',
        confirmDeleteSong: 'Remove "$1" from the playlist?',
        confirmDeleteBg: 'Remove this background image?',
        confirmDeleteSongHint: 'You can restore removed songs anytime using the Restore button in the playlist footer.',
        confirmDeleteBgHint: 'You can restore removed backgrounds anytime using the Restore BGs button in Settings.',
        confirmDeleteYes: 'Delete',
        restoreSongsModalTitle: 'Restore Deleted Songs',
        restoreBgsModalTitle: 'Restore Deleted Backgrounds',
        restoreAllBtn: 'Restore All',
        emptyBinBtn: 'Delete All Permanently',
        hideAllPermBtn: 'Hide All Permanently',
        clearBinMixedBtn: 'Delete / Hide All',
        confirmPermDeleteTitle: 'Confirm Permanent Delete',
        confirmPermDeleteYes: 'Delete Permanently',
        confirmHidePermTitle: 'Confirm Hide Permanently',
        confirmHidePermYes: 'Hide Permanently',
        confirmEmptyBinTitle: 'Confirm Clear Bin',
        confirmEmptyBinYes: 'Confirm',
        confirmRestoreTitle: 'Confirm Restore All',
        confirmRestoreAllSongs: 'Restore all $1 songs from the bin?',
        confirmRestoreAllBgs: 'Restore all $1 backgrounds from the bin?',
        confirmRestoreAllHint: 'All deleted items will return to your active list.',
        restoreSingleTitle: 'Restore this item',
        permDeleteSingleTitle: 'Delete permanently',
        hidePermSingleTitle: 'Hide permanently',
        confirmPermDeleteItem: 'Permanently delete "$1" from storage?',
        confirmHidePermItem: 'Hide "$1" permanently?',
        confirmEmptyBinSongs: 'Permanently delete all $1 uploaded songs?',
        confirmEmptyBinBgs: 'Permanently delete all $1 uploaded backgrounds?',
        confirmHideAllSongs: 'Hide all $1 songs permanently?',
        confirmHideAllBgs: 'Hide all $1 backgrounds permanently?',
        confirmEmptyBinMixedSongs: 'Permanently delete $1 uploaded song(s) and hide $2 bundled/folder song(s)?',
        confirmEmptyBinMixedBgs: 'Permanently delete $1 uploaded background(s) and hide $2 bundled/folder background(s)?',
        confirmPermDeleteHint: 'Erases the uploaded copy from wallpaper storage permanently. This cannot be undone.',
        confirmHidePermHint: 'Original files on your PC or in the wallpaper package are never deleted. Use Reset to show hidden items again.',
        confirmResetTitle: 'Reset',
        confirmResetMsg: 'Choose what you want to reset:',
        confirmResetOptSettingsTitle: 'Settings & Hidden Items',
        confirmResetOptSettingsDesc: 'Layout, background, subtitles, clock, visualizer, audio, Restore Bin & permanently hidden items.',
        confirmResetOptPlaylistsTitle: 'Custom Playlists & Selections',
        confirmResetOptPlaylistsDesc: 'All custom playlists and song checkboxes.',
        confirmResetOptPresetsTitle: 'Saved Presets',
        confirmResetOptPresetsDesc: 'All user-saved presets. Built-in presets stay intact.',
        confirmResetOptMediaTitle: 'Uploaded Songs & Backgrounds',
        confirmResetOptMediaDesc: 'Permanently erase uploaded songs, MVs, covers, subtitles & backgrounds from wallpaper storage. Frees disk space or cleans data before unsubscribing.',
        confirmResetOptMediaCount: '$1 song(s), $2 BG(s)',
        confirmResetKeptHeading: 'Always kept safe:',
        confirmResetKeptPcFiles: 'Original files in your PC Custom Folders',
        confirmResetHint: 'Double confirmation: click Reset below, then click again to confirm.',
        confirmResetNoneSelected: 'Select at least one option to reset.',
        confirmResetYes: 'Reset',
        resetDoneToast: 'Reset complete.',
        resetPartialErrorToast: 'Reset finished, but $1 item(s) could not be deleted from disk.',
        confirmImportTitle: 'Import Backup',
        confirmImportMsg: 'Merge this backup into your library?',
        confirmImportWillHeading: 'Backup contents (merged safely):',
        confirmImportCounts: '$1 song(s), $2 BG(s), $3 preset(s), $4 playlist(s)',
        confirmImportMergeRule: 'Exact duplicates are skipped; different files with the same name are saved as _2.',
        confirmImportPlaylistsRule: 'Existing playlists, presets & hidden items are kept and merged (never replaced).',
        confirmImportApplySettings: 'Also overwrite wallpaper settings (layout, BG mode/filters, clock, visualizer, volume, UI language, subtitle display/furigana/karaoke/singer colors — not song lyric files)',
        confirmImportYes: 'Import',
        addSongDefaultBgLabel: 'Default BG',
        errDuplicateSong: 'This exact song is already in your library ("$1").',
        errDuplicateTitle: 'Another built-in song already uses the title "$1".',
        errDeleteFailed: 'Failed to delete item. Please try again.',
        confirmEmptyBinMixedHint: 'Uploaded copies will be erased permanently. Bundled and PC folder files are never deleted and can be shown again via Reset.',
        doneBtn: 'Done',
        noDeletedItems: 'No deleted items.',
        totalSelectedTime: 'Total Selected Time',
        subLangJa: 'Japanese Subtitles',
        subLangRo: 'Romaji Subtitles',
        subLangEn: 'English Subtitles',
        subLangKo: 'Korean Subtitles',
        subLangZh: 'Chinese Subtitles',
        subLangId: 'Indonesian Subtitles',
        subStack: 'Stack',
        subSplit: 'Split',
        subStackTitle: 'Stacked Subtitles (up to 2 languages)',
        subSplitTitle: 'Side-by-Side Subtitles (up to 2 languages)',
        bgTitle: 'Background',
        bgMvFull: 'MV (Full Screen)',
        bgMvSmall: 'MV (Small Window)',
        bgImage: 'Image',
        bgSize: 'BG Size',
        bgXOffset: 'BG X-Offset',
        bgYOffset: 'BG Y-Offset',
        bgMouseAnim: 'BG Mouse Animation',
        filterTitle: 'FILTER',
        brightness: 'Brightness',
        saturation: 'Saturation',
        contrast: 'Contrast',
        blur: 'Blur',
        selectBgTitle: 'Select BG Image',
        useSongDefault: "Use Song's Default",
        slideshow: 'Slideshow',
        slideshowTitle: 'Automatically cycle through all background images in a loop',
        everyLabel: 'Every',
        layoutTitle: 'Layout',
        showRuby: 'Show Ruby',
        karaokeWipe: 'Karaoke Wipe',
        karaokeWipeTitle: "Fills each lyric line in time with the song's vocal phrasing",
        singerColors: 'Singer Colors',
        singerColorsTitle: 'Colors lines by singer on duet & group tracks',
        mirrorLayout: 'Mirror Layout',
        centerVertically: 'Center Vertically',
        layoutX: 'Layout X',
        layoutY: 'Layout Y',
        globalX: 'Global X',
        globalY: 'Global Y',
        smallMvX: 'Small MV X',
        smallMvY: 'Small MV Y',
        smallMvSize: 'Small MV Size',
        clockVisTitle: 'Clock & Visualizer',
        visualizer: 'Visualizer',
        clock24h: '24-Hour Format',
        showSeconds: 'Show Seconds',
        showTime: 'Show Time',
        useJst: 'Use JST (Tokyo)',
        timeOnTop: 'Time on Top',
        lockClock: 'Lock Clock',
        lockClockTitle: 'Keep the clock framed and docked in place even when other panels are hidden (uncheck for frameless draggable clock)',
        dateFormat: 'Date Format',
        dateFormatTitle: 'Click to change date format',
        weekdayOff: 'Off',
        addSongTitle: 'Add Custom Song',
        addSongModalTitle: 'Add Custom Song',
        addSongTitleLabel: 'Title',
        addSongArtistLabel: 'Artist',
        addSongAudioLabel: 'Audio File',
        addSongCoverLabel: 'Cover Art',
        addSongMvLabel: 'MV / Video',
        addSongSrtLabel: 'Subtitle .srt/.lrc/.ass',
        addSongOptionalTag: '(Optional)',
        addSongRequiredTag: '*',
        addSongNoFile: 'No file chosen',
        addSongHint: 'Cover art, MV (.webm), and subtitles (.srt/.lrc/.ass) are optional. Without audio, MV audio is used. Subtitles require a language suffix (_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id); word-timed .lrc/.ass give exact mid-line karaoke speed (UTF-8/UTF-16/Shift-JIS; optional [M]/[F]/[A]/[B]/[S1]-[S8] singer tags).',
        addSongSubmitBtn: 'Add Song',
        editSongTitle: 'Edit Custom Song',
        saveChangesBtn: 'Save Changes',
        keepCurrentFile: 'Current file (keep)',
        addBgBtn: 'Add BG',
        addBgTitle: 'Add Custom Background',
        errInvalidFile: 'Invalid file.',
        errNotSrtFile: '"$1" is not a .srt, .lrc, or .ass subtitle file.',
        errSrtTooLarge: '"$1" exceeds the max subtitle size.',
        errSrtReadFailed: 'Could not read "$1".',
        errSrtNoCues: '"$1" has no valid SRT timestamps (00:00:00,000 --> 00:00:00,000).',
        addSongSrtSuffixHint: '_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id (max 6)',
        errSrtMissingLang: '"$1" must include a language suffix (_ja, _romaji, _en, _ko, _zh, _id).',
        errSrtDuplicateLang: '"$1" skipped: $2 subtitle is already attached (max 1 per language).',
        errSrtMaxFiles: 'Maximum 6 subtitles (1 per language) allowed per song.',
        errUnsupportedAudio: '"$1" is not a supported audio format.',
        errAudioTooLarge: '"$1" exceeds max audio size ($2 MB).',
        errUnsupportedImage: '"$1" is not a supported image format.',
        errImageTooLarge: '"$1" exceeds max image size ($2 MB).',
        errUnsupportedVideo: '"$1" is not a supported video format (.webm).',
        errVideoTooLarge: '"$1" exceeds max MV video size ($2 MB).',
        errSaveSongFailed: 'Failed to save song (check file format, size limit, or max custom song count).',
        errCorruptAudio: 'Could not decode audio file (corrupt or unsupported audio stream).',
        errMvNoAudio: 'The MV "$1" has no audio track. Add a separate audio file.',
        errEmptyFile: '"$1" is empty (0 bytes).',
        errCorruptVideo: 'Could not decode MV video "$1" (corrupt or unsupported WebM video stream).',
        errMaxSongsReached: 'Maximum custom song limit ($1) reached.',
        errMaxBgsReached: 'Maximum custom background limit ($1) reached.',
        errStorageQuota: 'Storage full: could not save "$1". Free space or remove unused custom files.',
        errSingleSongModalOnly: 'Only 1 song can be added in this modal. Drop multiple songs directly onto the Playlist.',
        addSongUsingMvAudio: 'Using audio from MV',
        presetsTitle: 'Presets',
        selectPreset: 'Select Preset',
        newPresetPlaceholder: 'New preset name...',
        loadBtn: 'Load',
        saveNewBtn: 'Save New',
        overwriteBtn: 'Overwrite',
        deleteBtn: 'Delete',
        creditsBtn: 'Credits',
        resetSettingsBtn: 'Reset',
        exportCustomBtn: 'Export',
        exportCustomTitle: 'Export custom songs, BGs, settings, presets & playlists (.spbackup)',
        importCustomBtn: 'Import',
        importCustomTitle: 'Import custom backup (.spbackup)',
        exportCustomEmpty: 'No custom data to export.',
        exportCustomDone: 'Exported $1 song(s), $2 BG(s), $3 preset(s), $4 playlist(s).',
        exportCustomFailed: 'Failed to export custom backup.',
        exportBlockedWe: 'Wallpaper Engine blocks browser downloads. Start Run_SongPlayer.bat or export in Chrome/Edge.',
        importCustomDone: 'Imported $1 song(s), $2 BG(s), $3 preset(s), $5 playlist(s) ($4 skipped) + settings.',
        importCustomDoneNoSettings: 'Imported $1 song(s), $2 BG(s), $3 preset(s), $5 playlist(s) ($4 skipped).',
        importCustomInvalid: 'Invalid or corrupted .spbackup file.',
        filePickerBlockedLocal: 'Wallpaper Engine blocks file picker popups. Open this URL in Chrome/Edge to upload, or drag & drop files in Play in Window.',
        filePickerBlockedWe: 'Wallpaper Engine blocks file picker popups on desktop. Use Play in Window (drag & drop), Local Mode in a browser, or WE Custom Folder settings.',
        importCustomProgress: 'Importing custom backup...',
        clickToConfirm: 'Click again to confirm',
        creditsTitle: 'Credits',
        creditOriginal: 'Original Base Created by',
        creditUpgraded: 'Upgraded & Maintained by',
        creditSongsMvs: 'Songs & Most MVs',
        creditMeltMv: 'Melt MV',
        creditRayMv: 'ray MV',
        creditSpecialThanks: 'Special Thanks',
        creditKaraokeTiming: 'Karaoke Timing (CC-BY-SA 4.0)',
        creditKaraokeAuthors: 'Authors: Azurys, HayatoKurokami, natsumi, Nemesise, Rinchama, Sodachi, TACHYON (timings adapted)',
        creditIcons: 'Icons (CC BY 4.0 / OFL 1.1 / MIT)',
        creditRefNote: 'Korean Translation Reference: 레무0_0, kairan',
        creditDisclaimer1: 'This wallpaper is created for non-commercial, fan-made purposes only.',
        creditDisclaimer2: 'All copyrights to the music, videos, and original works belong to their respective creators.',
        copiedToast: '✔ Copied!',
        daysShort: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        daysFull: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
        monthsShort: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    },
    ja: {
        togglePlayer: 'プレーヤー表示切替',
        settingsPresets: '設定・プリセット',
        toggleSubtitles: '字幕表示切替',
        prevTrack: '前の曲',
        playPause: '再生 / 一時停止',
        nextTrack: '次の曲',
        shuffleOn: 'シャッフル: オン',
        shuffleOff: 'シャッフル: オフ',
        repeatAllTitle: '全曲リピート',
        repeatOneTitle: '1曲リピート',
        muteUnmute: 'ミュート切替',
        selectAll: 'すべて選択',
        switchPlaylists: 'プレイリスト切替・管理',
        createNewPlaylist: '新しいプレイリストを作成',
        newPlaylist: '新規プレイリスト',
        newPlaylistPlaceholder: '新しいプレイリスト名...',
        renamePlaylistPlaceholder: 'プレイリスト名を変更...',
        savePlaylistNameTitle: 'プレイリスト名を保存',
        addPlaylistTitle: 'プレイリストを追加',
        saveBtn: '保存',
        cancelBtn: 'キャンセル',
        plLangJa: '日本語タイトル',
        plLangRo: 'ローマ字タイトル',
        plLangEn: '英語タイトル',
        plLangKo: '韓国語タイトル',
        plLangZh: '中国語タイトル',
        plLangId: 'インドネシア語タイトル',
        defaultPlaylistName: 'プレイリスト',
        renamePrefix: '名前変更: ',
        deletePrefix: '削除: ',
        presetPower: '高画質（推奨）',
        presetEfficient: '省電力（超低負荷）',
        presetMvCinema: 'MV シネマ',
        oskClear: '消去',
        oskSpace: '空白',
        oskSave: '保存',
        searchSongsPlaceholder: '曲を検索...',
        noMatchingSongs: '一致する曲がありません',
        customTrackTitle: 'カスタム音声トラック',
        customTrackArtist: 'ローカルファイル',
        removeSongTitle: '曲を削除',
        restoreSongsLabel: '復元',
        removeBgTitle: '背景を削除',
        restoreBgsLabel: '背景を復元',
        confirmDeleteTitle: '削除の確認',
        confirmDeleteSong: '「$1」をプレイリストから削除しますか？',
        confirmDeleteBg: 'この背景画像を削除しますか？',
        confirmDeleteSongHint: '削除した曲はプレイリスト下部の「復元」ボタンからいつでも元に戻せます。',
        confirmDeleteBgHint: '削除した背景画像は設定内の「背景を復元」ボタンからいつでも元に戻せます。',
        confirmDeleteYes: '削除',
        restoreSongsModalTitle: '削除した曲を復元',
        restoreBgsModalTitle: '削除した背景を復元',
        restoreAllBtn: 'すべて復元',
        emptyBinBtn: 'すべて完全削除',
        hideAllPermBtn: 'すべて完全非表示',
        clearBinMixedBtn: 'すべて削除 / 非表示',
        confirmPermDeleteTitle: '完全削除の確認',
        confirmPermDeleteYes: '完全に削除',
        confirmHidePermTitle: '完全非表示の確認',
        confirmHidePermYes: '完全に非表示',
        confirmEmptyBinTitle: 'ゴミ箱を空にする確認',
        confirmEmptyBinYes: '実行',
        confirmRestoreTitle: '一括復元の確認',
        confirmRestoreAllSongs: 'ゴミ箱内の曲（$1件）をすべて復元しますか？',
        confirmRestoreAllBgs: 'ゴミ箱内の背景（$1件）をすべて復元しますか？',
        confirmRestoreAllHint: '削除されたすべての項目がリストに戻ります。',
        restoreSingleTitle: 'この項目を復元',
        permDeleteSingleTitle: '完全に削除',
        hidePermSingleTitle: '完全に非表示',
        confirmPermDeleteItem: '「$1」をストレージから完全に削除しますか？',
        confirmHidePermItem: '「$1」を完全に非表示にしますか？',
        confirmEmptyBinSongs: 'ゴミ箱内のアップロード曲（$1件）をすべて完全に削除しますか？',
        confirmEmptyBinBgs: 'ゴミ箱内のアップロード背景（$1件）をすべて完全に削除しますか？',
        confirmHideAllSongs: 'ゴミ箱内の曲（$1件）をすべて完全に非表示にしますか？',
        confirmHideAllBgs: 'ゴミ箱内の背景（$1件）をすべて完全に非表示にしますか？',
        confirmEmptyBinMixedSongs: 'アップロード曲 $1件を完全削除し、内蔵・フォルダ曲 $2件を完全非表示にしますか？',
        confirmEmptyBinMixedBgs: 'アップロード背景 $1件を完全削除し、内蔵・フォルダ背景 $2件を完全非表示にしますか？',
        confirmPermDeleteHint: 'アップロードしたコピーをストレージから完全に消去します。元に戻せません。',
        confirmHidePermHint: 'PC上や壁紙パッケージ内の元ファイルは削除されません。再表示するには「リセット」を使用してください。',
        confirmResetTitle: 'リセット',
        confirmResetMsg: 'リセットする項目を選択してください:',
        confirmResetOptSettingsTitle: '設定と非表示項目',
        confirmResetOptSettingsDesc: 'レイアウト・背景・字幕・時計・ビジュアライザー・音量、ゴミ箱と永久非表示項目を初期化します。',
        confirmResetOptPlaylistsTitle: 'カスタムプレイリストと曲の選択',
        confirmResetOptPlaylistsDesc: 'すべてのカスタムプレイリストと曲のチェック状態をリセットします。',
        confirmResetOptPresetsTitle: '保存済みプリセット',
        confirmResetOptPresetsDesc: 'ユーザーが保存したプリセットを削除します（内蔵プリセットは残ります）。',
        confirmResetOptMediaTitle: 'アップロード済みの曲と背景',
        confirmResetOptMediaDesc: '壁紙ストレージ内のアップロード済み曲・MV・カバー・字幕・背景を完全に消去します。空き容量の確保や購読解除前の整理に便利です。',
        confirmResetOptMediaCount: '曲 $1件・背景 $2件',
        confirmResetKeptHeading: '常に保持される項目:',
        confirmResetKeptPcFiles: 'PCのカスタムフォルダ内の元ファイル',
        confirmResetHint: '二重確認：下の「リセット」を押した後、もう一度押して確定してください。',
        confirmResetNoneSelected: 'リセットする項目を1つ以上選択してください。',
        confirmResetYes: 'リセット',
        resetDoneToast: 'リセットが完了しました。',
        resetPartialErrorToast: 'リセットは完了しましたが、$1 件をディスクから削除できませんでした。',
        confirmImportTitle: 'バックアップをインポート',
        confirmImportMsg: 'このバックアップをライブラリに統合しますか？',
        confirmImportWillHeading: 'バックアップ内容（安全に統合）:',
        confirmImportCounts: '曲 $1件、背景 $2件、プリセット $3件、プレイリスト $4件',
        confirmImportMergeRule: '完全一致する重複はスキップされ、同名で別内容のファイルは _2 として保存されます。',
        confirmImportPlaylistsRule: '既存のプレイリスト・プリセット・非表示項目は保持して統合されます（上書きされません）。',
        confirmImportApplySettings: '壁紙の設定も上書きする（レイアウト、背景モード・フィルター、時計、ビジュアライザー、音量、UI言語、字幕表示・ふりがな・カラオケ・歌唱色設定 ※曲の字幕ファイルは変更されません）',
        confirmImportYes: 'インポート',
        addSongDefaultBgLabel: 'デフォルト背景',
        errDuplicateSong: 'この曲はすでにライブラリに存在します（「$1」）。',
        errDuplicateTitle: '別の内蔵曲がすでに「$1」というタイトルを使用しています。',
        errDeleteFailed: '項目を削除できませんでした。もう一度お試しください。',
        confirmEmptyBinMixedHint: 'アップロード済みのコピーは完全に消去されます。内蔵およびPCフォルダの元ファイルは削除されず、リセットで再表示できます。',
        doneBtn: '完了',
        noDeletedItems: '削除された項目はありません。',
        totalSelectedTime: '選択曲の合計時間',
        subLangJa: '日本語字幕',
        subLangRo: 'ローマ字字幕',
        subLangEn: '英語字幕',
        subLangKo: '韓国語字幕',
        subLangZh: '中国語字幕',
        subLangId: 'インドネシア語字幕',
        subStack: '上下',
        subSplit: '左右',
        subStackTitle: '上下表示 (最大2言語)',
        subSplitTitle: '左右並列表示 (最大2言語)',
        bgTitle: '背景',
        bgMvFull: 'MV (全画面)',
        bgMvSmall: 'MV (小窓)',
        bgImage: '静止画',
        bgSize: '背景サイズ',
        bgXOffset: '背景 X 位置',
        bgYOffset: '背景 Y 位置',
        bgMouseAnim: 'マウス視差効果',
        filterTitle: 'フィルター',
        brightness: '明るさ',
        saturation: '彩度',
        contrast: 'コントラスト',
        blur: 'ぼかし',
        selectBgTitle: '背景画像を選択',
        useSongDefault: '曲のデフォルトを使用',
        slideshow: 'スライドショー',
        slideshowTitle: 'すべての背景画像を順番に自動切替',
        everyLabel: '間隔',
        layoutTitle: 'レイアウト',
        showRuby: 'ルビ表示',
        karaokeWipe: 'カラオケワイプ',
        karaokeWipeTitle: 'ボーカルの歌い方に合わせて歌詞を塗りつぶし',
        singerColors: 'パート別カラー',
        singerColorsTitle: 'デュエット・複数歌唱曲で歌手別の色を表示',
        mirrorLayout: '左右反転レイアウト',
        centerVertically: '上下中央揃え',
        layoutX: 'レイアウト X',
        layoutY: 'レイアウト Y',
        globalX: '全体 X',
        globalY: '全体 Y',
        smallMvX: '小窓MV X',
        smallMvY: '小窓MV Y',
        smallMvSize: '小窓MVサイズ',
        clockVisTitle: '時計・ビジュアライザー',
        visualizer: 'ビジュアライザー',
        clock24h: '24時間表記',
        showSeconds: '秒を表示',
        showTime: '時刻を表示',
        useJst: 'JST (東京) を使用',
        timeOnTop: '時刻を上段に',
        lockClock: '時計を固定',
        lockClockTitle: '他のパネルが非表示の時も時計の枠と位置を固定（オフで枠なし・移動可能）',
        dateFormat: '日付形式',
        dateFormatTitle: 'クリックして日付形式を変更',
        weekdayOff: '非表示',
        addSongTitle: 'カスタム曲を追加',
        addSongModalTitle: 'カスタム曲を追加',
        addSongTitleLabel: '曲名',
        addSongArtistLabel: 'アーティスト',
        addSongAudioLabel: '音声ファイル',
        addSongCoverLabel: 'カバー画像',
        addSongMvLabel: 'MV・動画',
        addSongSrtLabel: '字幕 .srt/.lrc/.ass',
        addSongOptionalTag: '（任意）',
        addSongRequiredTag: '*',
        addSongNoFile: '未選択',
        addSongHint: 'カバー画像、MV (.webm)、字幕 (.srt/.lrc/.ass) は任意です。音声がない場合は MV の音声を使用します。字幕は言語コード (_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id) が必要です。単語タイム付き .lrc/.ass は歌唱速度に完全同期します（UTF-8/UTF-16/Shift-JIS対応、[M]/[F]/[A]/[B]/[S1]-[S8] タグ可）。',
        addSongSubmitBtn: '曲を追加',
        editSongTitle: 'カスタム曲を編集',
        saveChangesBtn: '変更を保存',
        keepCurrentFile: '現在のファイル（維持）',
        addBgBtn: '背景を追加',
        addBgTitle: 'カスタム背景を追加',
        errInvalidFile: '無効なファイルです。',
        errNotSrtFile: '「$1」は .srt / .lrc / .ass 字幕ファイルではありません。',
        errSrtTooLarge: '「$1」は字幕ファイルの最大サイズを超えています。',
        errSrtReadFailed: '「$1」を読み込めませんでした。',
        errSrtNoCues: '「$1」に有効な SRT タイムスタンプ (00:00:00,000 --> 00:00:00,000) がありません。',
        addSongSrtSuffixHint: '_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id (最大6件)',
        errSrtMissingLang: '「$1」には言語コード（_ja, _romaji, _en, _ko, _zh, _id）が必要です。',
        errSrtDuplicateLang: '「$1」をスキップしました：$2 字幕はすでに追加済みです（各言語1件まで）。',
        errSrtMaxFiles: '1曲につき字幕は最大6件（各言語1件）までです。',
        errUnsupportedAudio: '「$1」は対応していない音声形式です。',
        errAudioTooLarge: '「$1」は音声ファイルの最大サイズ ($2 MB) を超えています。',
        errUnsupportedImage: '「$1」は対応していない画像形式です。',
        errImageTooLarge: '「$1」は画像ファイルの最大サイズ ($2 MB) を超えています。',
        errUnsupportedVideo: '「$1」は対応していない動画形式です (.webm)。',
        errVideoTooLarge: '「$1」はMV動画の最大サイズ ($2 MB) を超えています。',
        errSaveSongFailed: '曲の保存に失敗しました（ファイル形式、サイズ上限、または登録上限を確認してください）。',
        errCorruptAudio: '音声ファイルをデコードできませんでした（破損または未対応の音声ストリームです）。',
        errMvNoAudio: 'MV「$1」には音声トラックがありません。別途、音声ファイルを追加してください。',
        errEmptyFile: '「$1」は空のファイルです (0 バイト)。',
        errCorruptVideo: 'MV 動画「$1」をデコードできませんでした（破損または未対応の WebM 映像です）。',
        errMaxSongsReached: 'カスタム楽曲の上限 ($1 件) に達しました。',
        errMaxBgsReached: 'カスタム背景の上限 ($1 件) に達しました。',
        errStorageQuota: 'ストレージ容量が不足しています:「$1」を保存できませんでした。',
        errSingleSongModalOnly: 'この画面では1曲のみ追加できます。複数曲はプレイリストへ直接ドロップしてください。',
        addSongUsingMvAudio: 'MVの音声を使用',
        presetsTitle: 'プリセット',
        selectPreset: 'プリセットを選択',
        newPresetPlaceholder: '新しいプリセット名...',
        loadBtn: '読込',
        saveNewBtn: '新規保存',
        overwriteBtn: '上書き',
        deleteBtn: '削除',
        creditsBtn: 'クレジット',
        resetSettingsBtn: 'リセット',
        exportCustomBtn: '書出',
        exportCustomTitle: 'カスタム曲・背景・設定・プリセット・プレイリストを書き出す (.spbackup)',
        importCustomBtn: '読込',
        importCustomTitle: 'カスタムバックアップを読み込む (.spbackup)',
        exportCustomEmpty: 'エクスポートできるカスタムデータがありません。',
        exportCustomDone: '曲 $1件・背景 $2件・プリセット $3件・プレイリスト $4件を書き出しました。',
        exportCustomFailed: 'カスタムバックアップのエクスポートに失敗しました。',
        exportBlockedWe: 'Wallpaper Engine ではブラウザのダウンロードがブロックされます。Run_SongPlayer.bat を起動するか Chrome/Edge で書き出してください。',
        importCustomDone: '曲 $1件・背景 $2件・プリセット $3件・プレイリスト $5件を読込（スキップ $4件）＋設定復元。',
        importCustomDoneNoSettings: '曲 $1件・背景 $2件・プリセット $3件・プレイリスト $5件を読込（スキップ $4件）。',
        importCustomInvalid: '無効または破損した .spbackup ファイルです。',
        filePickerBlockedLocal: 'Wallpaper Engine はファイル選択ダイアログをブロックします。Chrome/Edge でこの URL を開いてアップロードするか、「ウィンドウで再生」でドラッグ＆ドロップしてください。',
        filePickerBlockedWe: 'Wallpaper Engine のデスクトップ表示ではファイル選択がブロックされます。「ウィンドウで再生」でドラッグ＆ドロップ、ブラウザのローカルモード、または WE のカスタムフォルダ設定を使用してください。',
        importCustomProgress: 'カスタムバックアップをインポート中...',
        clickToConfirm: 'もう一度押して確定',
        creditsTitle: 'クレジット',
        creditOriginal: 'オリジナル制作',
        creditUpgraded: '機能拡張・保守',
        creditSongsMvs: '楽曲・主なMV',
        creditMeltMv: 'メルト MV',
        creditRayMv: 'ray MV',
        creditSpecialThanks: 'スペシャルサンクス',
        creditKaraokeTiming: 'カラオケタイミング (CC-BY-SA 4.0)',
        creditKaraokeAuthors: '制作者: Azurys, HayatoKurokami, natsumi, Nemesise, Rinchama, Sodachi, TACHYON（タイミング調整済み）',
        creditIcons: 'アイコン (CC BY 4.0 / OFL 1.1 / MIT)',
        creditRefNote: '韓国語翻訳参考: 레무0_0, kairan',
        creditDisclaimer1: 'この壁紙は非営利のファンメイド作品です。',
        creditDisclaimer2: '楽曲・映像・原作のすべての著作権は各権利者に帰属します。',
        copiedToast: '✔ コピーしました',
        daysShort: ['日', '月', '火', '水', '木', '金', '土'],
        daysFull: ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'],
        monthsShort: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
    },
    ko: {
        togglePlayer: '플레이어 표시 전환',
        settingsPresets: '설정 및 프리셋',
        toggleSubtitles: '자막 표시 전환',
        prevTrack: '이전 곡',
        playPause: '재생 / 일시정지',
        nextTrack: '다음 곡',
        shuffleOn: '셔플: 켜짐',
        shuffleOff: '셔플: 꺼짐',
        repeatAllTitle: '전체 반복',
        repeatOneTitle: '한 곡 반복',
        muteUnmute: '음소거 전환',
        selectAll: '전체 선택',
        switchPlaylists: '재생목록 전환 및 관리',
        createNewPlaylist: '새 재생목록 만들기',
        newPlaylist: '새 재생목록',
        newPlaylistPlaceholder: '새 재생목록 이름...',
        renamePlaylistPlaceholder: '재생목록 이름 변경...',
        savePlaylistNameTitle: '재생목록 이름 저장',
        addPlaylistTitle: '재생목록 추가',
        saveBtn: '저장',
        cancelBtn: '취소',
        plLangJa: '일본어 곡 제목',
        plLangRo: '로마자 곡 제목',
        plLangEn: '영어 곡 제목',
        plLangKo: '한국어 곡 제목',
        plLangZh: '중국어 곡 제목',
        plLangId: '인도네시아어 곡 제목',
        defaultPlaylistName: '재생목록',
        renamePrefix: '이름 변경: ',
        deletePrefix: '삭제: ',
        presetPower: '고성능 (권장)',
        presetEfficient: '절전 (초저전력)',
        presetMvCinema: 'MV 시네마',
        oskClear: '지우기',
        oskSpace: '공백',
        oskSave: '저장',
        searchSongsPlaceholder: '곡 검색...',
        noMatchingSongs: '일치하는 곡이 없습니다',
        customTrackTitle: '사용자 지정 오디오 트랙',
        customTrackArtist: '로컬 파일',
        removeSongTitle: '곡 삭제',
        restoreSongsLabel: '복원',
        removeBgTitle: '배경 삭제',
        restoreBgsLabel: '배경 복원',
        confirmDeleteTitle: '삭제 확인',
        confirmDeleteSong: '"$1"을(를) 재생목록에서 삭제하시겠습니까?',
        confirmDeleteBg: '이 배경 이미지를 삭제하시겠습니까?',
        confirmDeleteSongHint: '삭제된 곡은 재생목록 하단의 "복원" 버튼으로 언제든지 되돌릴 수 있습니다.',
        confirmDeleteBgHint: '삭제된 배경은 설정의 "배경 복원" 버튼으로 언제든지 되돌릴 수 있습니다.',
        confirmDeleteYes: '삭제',
        restoreSongsModalTitle: '삭제된 곡 복원',
        restoreBgsModalTitle: '삭제된 배경 복원',
        restoreAllBtn: '모두 복원',
        emptyBinBtn: '모두 영구 삭제',
        hideAllPermBtn: '모두 영구 숨기기',
        clearBinMixedBtn: '모두 삭제 / 숨기기',
        confirmPermDeleteTitle: '영구 삭제 확인',
        confirmPermDeleteYes: '영구 삭제',
        confirmHidePermTitle: '영구 숨기기 확인',
        confirmHidePermYes: '영구 숨기기',
        confirmEmptyBinTitle: '휴지통 비우기 확인',
        confirmEmptyBinYes: '확인',
        confirmRestoreTitle: '전체 복원 확인',
        confirmRestoreAllSongs: '휴지통의 곡 $1개를 모두 복원하시겠습니까?',
        confirmRestoreAllBgs: '휴지통의 배경 $1개를 모두 복원하시겠습니까?',
        confirmRestoreAllHint: '삭제된 모든 항목이 목록으로 돌아옵니다.',
        restoreSingleTitle: '이 항목 복원',
        permDeleteSingleTitle: '영구 삭제',
        hidePermSingleTitle: '영구 숨기기',
        confirmPermDeleteItem: '"$1" 항목을 저장소에서 영구 삭제하시겠습니까?',
        confirmHidePermItem: '"$1" 항목을 영구적으로 숨기시겠습니까?',
        confirmEmptyBinSongs: '업로드한 곡 $1개를 모두 영구 삭제하시겠습니까?',
        confirmEmptyBinBgs: '업로드한 배경 $1개를 모두 영구 삭제하시겠습니까?',
        confirmHideAllSongs: '휴지통의 곡 $1개를 모두 영구 숨기기하시겠습니까?',
        confirmHideAllBgs: '휴지통의 배경 $1개를 모두 영구 숨기기하시겠습니까?',
        confirmEmptyBinMixedSongs: '업로드한 곡 $1개를 영구 삭제하고 기본/폴더 곡 $2개를 영구 숨기기하시겠습니까?',
        confirmEmptyBinMixedBgs: '업로드한 배경 $1개를 영구 삭제하고 기본/폴더 배경 $2개를 영구 숨기기하시겠습니까?',
        confirmPermDeleteHint: '업로드한 사본을 배경화면 저장소에서 영구적으로 삭제합니다. 되돌릴 수 없습니다.',
        confirmHidePermHint: 'PC 폴더나 배경화면 패키지의 원본 파일은 삭제되지 않습니다. 다시 표시하려면 초기화를 사용하세요.',
        confirmResetTitle: '초기화',
        confirmResetMsg: '초기화할 항목을 선택하세요:',
        confirmResetOptSettingsTitle: '설정 및 숨긴 항목',
        confirmResetOptSettingsDesc: '레이아웃, 배경, 자막, 시계, 비주얼라이저, 오디오, 휴지통 및 영구 숨김 항목을 초기화합니다.',
        confirmResetOptPlaylistsTitle: '사용자 지정 재생목록 및 곡 선택',
        confirmResetOptPlaylistsDesc: '모든 사용자 지정 재생목록과 곡 선택 상태를 초기화합니다.',
        confirmResetOptPresetsTitle: '저장된 프리셋',
        confirmResetOptPresetsDesc: '사용자가 저장한 모든 프리셋을 삭제합니다(기본 프리셋은 유지됨).',
        confirmResetOptMediaTitle: '업로드한 곡 및 배경',
        confirmResetOptMediaDesc: '배경화면 저장소에서 업로드한 곡, MV, 커버, 자막, 배경을 영구 삭제합니다. 디스크 용량 확보나 구독 취소 전 정리에 유용합니다.',
        confirmResetOptMediaCount: '곡 $1개, 배경 $2개',
        confirmResetKeptHeading: '항상 안전하게 유지:',
        confirmResetKeptPcFiles: 'PC 사용자 지정 폴더의 원본 파일',
        confirmResetHint: '이중 확인: 아래 초기화를 누른 뒤 한 번 더 눌러 확인하세요.',
        confirmResetNoneSelected: '초기화할 항목을 하나 이상 선택하세요.',
        confirmResetYes: '초기화',
        resetDoneToast: '초기화가 완료되었습니다.',
        resetPartialErrorToast: '초기화를 완료했지만 $1개 항목을 디스크에서 삭제하지 못했습니다.',
        confirmImportTitle: '백업 가져오기',
        confirmImportMsg: '이 백업을 라이브러리에 병합하시겠습니까?',
        confirmImportWillHeading: '백업 내용 (안전하게 병합):',
        confirmImportCounts: '곡 $1개, 배경 $2개, 프리셋 $3개, 재생목록 $4개',
        confirmImportMergeRule: '완전히 동일한 중복은 건너뛰며, 이름이 같고 다른 파일은 _2로 저장됩니다.',
        confirmImportPlaylistsRule: '기존 재생목록, 프리셋, 숨긴 항목은 유지되며 병합됩니다(덮어쓰지 않음).',
        confirmImportApplySettings: '배경화면 설정도 덮어쓰기 (레이아웃, 배경 모드/필터, 시계, 비주얼라이저, 볼륨, UI 언어, 자막 표시/후리가나/가라오케/가수 색상 — 곡 자막 파일은 변경되지 않음)',
        confirmImportYes: '가져오기',
        addSongDefaultBgLabel: '기본 배경',
        errDuplicateSong: '이 곡은 이미 라이브러리에 있습니다 ("$1").',
        errDuplicateTitle: '다른 기본 곡이 이미 "$1" 제목을 사용하고 있습니다.',
        errDeleteFailed: '항목을 삭제하지 못했습니다. 다시 시도해 주세요.',
        confirmEmptyBinMixedHint: '업로드한 사본은 영구 삭제됩니다. 기본 및 PC 폴더 원본 파일은 삭제되지 않으며 초기화로 다시 표시할 수 있습니다.',
        doneBtn: '완료',
        noDeletedItems: '삭제된 항목이 없습니다.',
        totalSelectedTime: '선택된 곡 총 시간',
        subLangJa: '일본어 자막',
        subLangRo: '로마자 자막',
        subLangEn: '영어 자막',
        subLangKo: '한국어 자막',
        subLangZh: '중국어 자막',
        subLangId: '인도네시아어 자막',
        subStack: '상하',
        subSplit: '좌우',
        subStackTitle: '상하 자막 (최대 2개 언어)',
        subSplitTitle: '좌우 분할 자막 (최대 2개 언어)',
        bgTitle: '배경',
        bgMvFull: 'MV (전체 화면)',
        bgMvSmall: 'MV (작은 창)',
        bgImage: '이미지',
        bgSize: '배경 크기',
        bgXOffset: '배경 X 위치',
        bgYOffset: '배경 Y 위치',
        bgMouseAnim: '마우스 배경 움직임',
        filterTitle: '필터',
        brightness: '밝기',
        saturation: '채도',
        contrast: '대비',
        blur: '흐림',
        selectBgTitle: '배경 이미지 선택',
        useSongDefault: '곡 기본 배경 사용',
        slideshow: '슬라이드쇼',
        slideshowTitle: '모든 배경 이미지를 순서대로 자동 전환',
        everyLabel: '간격',
        layoutTitle: '레이아웃',
        showRuby: '루비(후리가나) 표시',
        karaokeWipe: '가라오케 와이프',
        karaokeWipeTitle: '보컬 타이밍에 맞춰 가사 진행을 표시',
        singerColors: '파트별 가수 색상',
        singerColorsTitle: '듀엣 및 합창 곡에서 가수별 색상 표시',
        mirrorLayout: '좌우 반전 레이아웃',
        centerVertically: '세로 가운데 정렬',
        layoutX: '레이아웃 X',
        layoutY: '레이아웃 Y',
        globalX: '전체 X',
        globalY: '전체 Y',
        smallMvX: '작은 MV X',
        smallMvY: '작은 MV Y',
        smallMvSize: '작은 MV 크기',
        clockVisTitle: '시계 및 비주얼라이저',
        visualizer: '비주얼라이저',
        clock24h: '24시간 형식',
        showSeconds: '초 표시',
        showTime: '시간 표시',
        useJst: 'JST (도쿄) 사용',
        timeOnTop: '시간을 위쪽에',
        lockClock: '시계 고정',
        lockClockTitle: '다른 패널이 숨겨져도 시계 테두리와 위치를 고정합니다 (해제 시 프레임 없이 이동 가능)',
        dateFormat: '날짜 형식',
        dateFormatTitle: '클릭하여 날짜 형식 변경',
        weekdayOff: '끔',
        addSongTitle: '사용자 지정 곡 추가',
        addSongModalTitle: '사용자 지정 곡 추가',
        addSongTitleLabel: '제목',
        addSongArtistLabel: '아티스트',
        addSongAudioLabel: '오디오 파일',
        addSongCoverLabel: '앨범 커버',
        addSongMvLabel: 'MV / 영상',
        addSongSrtLabel: '자막 .srt/.lrc/.ass',
        addSongOptionalTag: '(선택)',
        addSongRequiredTag: '*',
        addSongNoFile: '선택된 파일 없음',
        addSongHint: '커버, MV(.webm), 자막(.srt/.lrc/.ass)은 선택 사항입니다. 오디오가 없으면 MV 오디오가 사용됩니다. 자막은 언어 코드(_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id)가 필요하며 단어 타이밍 .lrc/.ass는 가창 속도에 정밀 동기화됩니다(UTF-8/UTF-16/Shift-JIS 지원, [M]/[F]/[A]/[B]/[S1]-[S8] 태그 가능).',
        addSongSubmitBtn: '곡 추가',
        editSongTitle: '사용자 지정 곡 편집',
        saveChangesBtn: '변경 사항 저장',
        keepCurrentFile: '현재 파일 (유지)',
        addBgBtn: '배경 추가',
        addBgTitle: '사용자 지정 배경 추가',
        errInvalidFile: '잘못된 파일입니다.',
        errNotSrtFile: '"$1"은(는) .srt/.lrc/.ass 자막 파일이 아닙니다.',
        errSrtTooLarge: '"$1"이(가) 최대 자막 크기를 초과합니다.',
        errSrtReadFailed: '"$1"을(를) 읽을 수 없습니다.',
        errSrtNoCues: '"$1"에 유효한 SRT 타임스탬프(00:00:00,000 --> 00:00:00,000)가 없습니다.',
        addSongSrtSuffixHint: '_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id (최대 6개)',
        errSrtMissingLang: '"$1" 파일명에는 언어 코드(_ja, _romaji, _en, _ko, _zh, _id)가 포함되어야 합니다.',
        errSrtDuplicateLang: '"$1" 건너뜀: $2 자막이 이미 첨부되어 있습니다(언어당 최대 1개).',
        errSrtMaxFiles: '곡당 자막은 최대 6개(언어별 1개)까지 첨부할 수 있습니다.',
        errUnsupportedAudio: '"$1"은(는) 지원되지 않는 오디오 형식입니다.',
        errAudioTooLarge: '"$1"이(가) 최대 오디오 크기($2 MB)를 초과합니다.',
        errUnsupportedImage: '"$1"은(는) 지원되지 않는 이미지 형식입니다.',
        errImageTooLarge: '"$1"이(가) 최대 이미지 크기($2 MB)를 초과합니다.',
        errUnsupportedVideo: '"$1"은(는) 지원되지 않는 동영상 형식입니다(.webm).',
        errVideoTooLarge: '"$1"이(가) 최대 MV 동영상 크기($2 MB)를 초과합니다.',
        errSaveSongFailed: '곡을 저장하지 못했습니다(파일 형식, 크기 제한 또는 최대 추가 곡 수를 확인하세요).',
        errCorruptAudio: '오디오 파일을 디코딩할 수 없습니다(손상되었거나 지원되지 않는 오디오 스트림입니다).',
        errMvNoAudio: 'MV "$1"에 오디오 트랙이 없습니다. 별도의 오디오 파일을 추가하세요.',
        errEmptyFile: '"$1" 파일이 비어 있습니다(0바이트).',
        errCorruptVideo: 'MV 동영상 "$1"을(를) 디코딩할 수 없습니다(손상되었거나 지원되지 않는 WebM 영상).',
        errMaxSongsReached: '사용자 지정 곡 최대 개수($1개)에 도달했습니다.',
        errMaxBgsReached: '사용자 지정 배경 최대 개수($1개)에 도달했습니다.',
        errStorageQuota: '저장 공간이 부족합니다: "$1"을(를) 저장하지 못했습니다.',
        errSingleSongModalOnly: '이 창에서는 1곡만 추가할 수 있습니다. 여러 곡은 재생목록에 직접 드롭하세요.',
        addSongUsingMvAudio: 'MV 오디오 사용',
        presetsTitle: '프리셋',
        selectPreset: '프리셋 선택',
        newPresetPlaceholder: '새 프리셋 이름...',
        loadBtn: '불러오기',
        saveNewBtn: '새로 저장',
        overwriteBtn: '덮어쓰기',
        deleteBtn: '삭제',
        creditsBtn: '크레딧',
        resetSettingsBtn: '초기화',
        exportCustomBtn: '내보내기',
        exportCustomTitle: '커스텀 곡, 배경, 설정, 프리셋 및 재생목록 내보내기 (.spbackup)',
        importCustomBtn: '가져오기',
        importCustomTitle: '커스텀 백업 가져오기 (.spbackup)',
        exportCustomEmpty: '내보낼 커스텀 데이터가 없습니다.',
        exportCustomDone: '곡 $1개, 배경 $2개, 프리셋 $3개, 재생목록 $4개를 내보냈습니다.',
        exportCustomFailed: '커스텀 백업 내보내기에 실패했습니다.',
        exportBlockedWe: 'Wallpaper Engine에서는 브라우저 다운로드가 차단됩니다. Run_SongPlayer.bat를 실행하거나 Chrome/Edge에서 내보내세요.',
        importCustomDone: '곡 $1개, 배경 $2개, 프리셋 $3개, 재생목록 $5개 가져오기 완료 ($4개 건너뜀) + 설정 복원.',
        importCustomDoneNoSettings: '곡 $1개, 배경 $2개, 프리셋 $3개, 재생목록 $5개 가져오기 완료 ($4개 건너뜀).',
        importCustomInvalid: '유효하지 않거나 손상된 .spbackup 파일입니다.',
        filePickerBlockedLocal: 'Wallpaper Engine은 파일 선택 창을 차단합니다. Chrome/Edge에서 이 URL을 열어 업로드하거나 "창에서 재생"에서 드래그 앤 드롭하세요.',
        filePickerBlockedWe: 'Wallpaper Engine 바탕화면 모드에서는 파일 선택 창이 차단됩니다. "창에서 재생"(드래그 앤 드롭), 브라우저 로컬 모드 또는 WE 사용자 지정 폴더 설정을 사용하세요.',
        importCustomProgress: '커스텀 백업 가져오는 중...',
        clickToConfirm: '다시 눌러 확인',
        creditsTitle: '크레딧',
        creditOriginal: '원본 베이스 제작',
        creditUpgraded: '업그레이드 및 유지보수',
        creditSongsMvs: '수록곡 및 주요 MV',
        creditMeltMv: '멜트 MV',
        creditRayMv: 'ray MV',
        creditSpecialThanks: '도움을 주신 분들',
        creditKaraokeTiming: '가라오케 타이밍 (CC-BY-SA 4.0)',
        creditKaraokeAuthors: '제작자: Azurys, HayatoKurokami, natsumi, Nemesise, Rinchama, Sodachi, TACHYON (타이밍 보정됨)',
        creditIcons: '아이콘 (CC BY 4.0 / OFL 1.1 / MIT)',
        creditRefNote: '한국어 번역 참고: 레무0_0, kairan',
        creditDisclaimer1: '이 배경화면은 비상업적 팬메이드 목적으로 제작되었습니다.',
        creditDisclaimer2: '음악, 영상 및 원작의 모든 저작권은 각 원작자에게 있습니다.',
        copiedToast: '✔ 복사됨!',
        daysShort: ['일', '월', '화', '수', '목', '금', '토'],
        daysFull: ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'],
        monthsShort: ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월']
    },
    zh: {
        togglePlayer: '切换播放器显示',
        settingsPresets: '设置与预设',
        toggleSubtitles: '切换字幕显示',
        prevTrack: '上一首',
        playPause: '播放 / 暂停',
        nextTrack: '下一首',
        shuffleOn: '随机播放：开',
        shuffleOff: '随机播放：关',
        repeatAllTitle: '列表循环',
        repeatOneTitle: '单曲循环',
        muteUnmute: '静音 / 取消静音',
        selectAll: '全选',
        switchPlaylists: '切换或管理播放列表',
        createNewPlaylist: '新建播放列表',
        newPlaylist: '新建播放列表',
        newPlaylistPlaceholder: '新播放列表名称...',
        renamePlaylistPlaceholder: '重命名播放列表...',
        savePlaylistNameTitle: '保存播放列表名称',
        addPlaylistTitle: '添加播放列表',
        saveBtn: '保存',
        cancelBtn: '取消',
        plLangJa: '日语曲目标题',
        plLangRo: '罗马音曲目标题',
        plLangEn: '英语曲目标题',
        plLangKo: '韩语曲目标题',
        plLangZh: '中文曲目标题',
        plLangId: '印尼语曲目标题',
        defaultPlaylistName: '播放列表',
        renamePrefix: '重命名：',
        deletePrefix: '删除：',
        presetPower: '性能（推荐）',
        presetEfficient: '节能（超低功耗）',
        presetMvCinema: 'MV 影院模式',
        oskClear: '清空',
        oskSpace: '空格',
        oskSave: '保存',
        searchSongsPlaceholder: '搜索歌曲...',
        noMatchingSongs: '未找到匹配的歌曲',
        customTrackTitle: '自定义音频曲目',
        customTrackArtist: '本地文件',
        removeSongTitle: '删除歌曲',
        restoreSongsLabel: '恢复',
        removeBgTitle: '删除背景',
        restoreBgsLabel: '恢复背景',
        confirmDeleteTitle: '确认删除',
        confirmDeleteSong: '确定从播放列表中删除「$1」吗？',
        confirmDeleteBg: '确定删除这张背景图片吗？',
        confirmDeleteSongHint: '已删除的歌曲可随时通过播放列表底部的“恢复”按钮找回。',
        confirmDeleteBgHint: '已删除的背景可通过设置中的“恢复背景”按钮随时找回。',
        confirmDeleteYes: '删除',
        restoreSongsModalTitle: '恢复已删除歌曲',
        restoreBgsModalTitle: '恢复已删除背景',
        restoreAllBtn: '全部恢复',
        emptyBinBtn: '全部永久删除',
        hideAllPermBtn: '全部永久隐藏',
        clearBinMixedBtn: '全部删除 / 隐藏',
        confirmPermDeleteTitle: '确认永久删除',
        confirmPermDeleteYes: '永久删除',
        confirmHidePermTitle: '确认永久隐藏',
        confirmHidePermYes: '永久隐藏',
        confirmEmptyBinTitle: '确认清空回收站',
        confirmEmptyBinYes: '确认',
        confirmRestoreTitle: '确认全部恢复',
        confirmRestoreAllSongs: '确定从回收站恢复全部 $1 首歌曲吗？',
        confirmRestoreAllBgs: '确定从回收站恢复全部 $1 张背景吗？',
        confirmRestoreAllHint: '所有已删除的项目都将返回列表。',
        restoreSingleTitle: '恢复此项',
        permDeleteSingleTitle: '永久删除',
        hidePermSingleTitle: '永久隐藏',
        confirmPermDeleteItem: '确定从存储中永久删除“$1”吗？',
        confirmHidePermItem: '确定永久隐藏“$1”吗？',
        confirmEmptyBinSongs: '确定永久删除全部 $1 首上传歌曲吗？',
        confirmEmptyBinBgs: '确定永久删除全部 $1 张上传背景吗？',
        confirmHideAllSongs: '确定永久隐藏回收站中的全部 $1 首歌曲吗？',
        confirmHideAllBgs: '确定永久隐藏回收站中的全部 $1 张背景吗？',
        confirmEmptyBinMixedSongs: '永久删除 $1 首上传歌曲，并永久隐藏 $2 首内置/文件夹歌曲？',
        confirmEmptyBinMixedBgs: '永久删除 $1 张上传背景，并永久隐藏 $2 张内置/文件夹背景？',
        confirmPermDeleteHint: '将从壁纸存储中永久抹除已上传的副本，无法撤销。',
        confirmHidePermHint: '不会删除电脑文件夹或壁纸包中的原始文件。使用“重置”可重新显示已隐藏项目。',
        confirmResetTitle: '重置',
        confirmResetMsg: '选择要重置的内容：',
        confirmResetOptSettingsTitle: '设置与隐藏项目',
        confirmResetOptSettingsDesc: '重置布局、背景、字幕、时钟、可视化、音频、回收站及永久隐藏项目。',
        confirmResetOptPlaylistsTitle: '自定义播放列表与曲目勾选',
        confirmResetOptPlaylistsDesc: '清除所有自定义播放列表与曲目勾选状态。',
        confirmResetOptPresetsTitle: '已保存预设',
        confirmResetOptPresetsDesc: '删除所有用户保存的预设（保留内置预设）。',
        confirmResetOptMediaTitle: '已上传歌曲与背景',
        confirmResetOptMediaDesc: '从壁纸存储中永久抹除已上传歌曲、MV、封面、字幕与背景。适合释放空间或在取消订阅前清理数据。',
        confirmResetOptMediaCount: '$1 首歌曲、$2 张背景',
        confirmResetKeptHeading: '始终安全保留：',
        confirmResetKeptPcFiles: '电脑自定义文件夹中的原始文件',
        confirmResetHint: '双重确认：点击下方“重置”后，请再次点击以确认。',
        confirmResetNoneSelected: '请至少选择一项要重置的内容。',
        confirmResetYes: '重置',
        resetDoneToast: '重置完成。',
        resetPartialErrorToast: '重置已完成，但有 $1 个文件无法从磁盘删除。',
        confirmImportTitle: '导入备份',
        confirmImportMsg: '要将此备份合并到您的媒体库吗？',
        confirmImportWillHeading: '备份内容（安全合并）：',
        confirmImportCounts: '$1 首歌曲、$2 张背景、$3 个预设、$4 个播放列表',
        confirmImportMergeRule: '完全相同的重复文件会自动跳过；同名但内容不同的文件将保存为 _2。',
        confirmImportPlaylistsRule: '现有的播放列表、预设和隐藏项目将保留并合并（不会替换）。',
        confirmImportApplySettings: '同时覆盖壁纸设置（布局、背景模式/滤镜、时钟、可视化、音量、界面语言，以及字幕显示/假名/卡拉OK/歌手配色——不会修改歌曲字幕文件）',
        confirmImportYes: '导入',
        addSongDefaultBgLabel: '默认背景',
        errDuplicateSong: '这首歌已存在于媒体库中（“$1”）。',
        errDuplicateTitle: '另一首内置歌曲已使用标题“$1”。',
        errDeleteFailed: '删除项目失败，请重试。',
        confirmEmptyBinMixedHint: '已上传的副本将被永久删除；内置及电脑文件夹中的原文件不会被删除，可通过重置重新显示。',
        doneBtn: '完成',
        noDeletedItems: '没有已删除的项目。',
        totalSelectedTime: '已选曲目总时长',
        subLangJa: '日语字幕',
        subLangRo: '罗马音字幕',
        subLangEn: '英语字幕',
        subLangKo: '韩语字幕',
        subLangZh: '中文字幕',
        subLangId: '印尼语字幕',
        subStack: '上下',
        subSplit: '左右',
        subStackTitle: '上下双语字幕（最多2种语言）',
        subSplitTitle: '左右并排字幕（最多2种语言）',
        bgTitle: '背景',
        bgMvFull: 'MV (全屏)',
        bgMvSmall: 'MV (小窗)',
        bgImage: '图片',
        bgSize: '背景缩放',
        bgXOffset: '背景 X 偏移',
        bgYOffset: '背景 Y 偏移',
        bgMouseAnim: '鼠标视差动画',
        filterTitle: '滤镜',
        brightness: '亮度',
        saturation: '饱和度',
        contrast: '对比度',
        blur: '模糊',
        selectBgTitle: '选择背景图片',
        useSongDefault: '使用曲目默认背景',
        slideshow: '幻灯片轮播',
        slideshowTitle: '自动循环切换所有背景图片',
        everyLabel: '间隔',
        layoutTitle: '布局',
        showRuby: '显示注音假名',
        karaokeWipe: '卡拉OK逐行扫色',
        karaokeWipeTitle: '随演唱节奏同步填充每行歌词',
        singerColors: '分唱颜色',
        singerColorsTitle: '在合唱曲目中按歌手区分歌词颜色',
        mirrorLayout: '镜像布局',
        centerVertically: '垂直居中',
        layoutX: '布局 X',
        layoutY: '布局 Y',
        globalX: '全局 X',
        globalY: '全局 Y',
        smallMvX: '小窗 MV X',
        smallMvY: '小窗 MV Y',
        smallMvSize: '小窗 MV 大小',
        clockVisTitle: '时钟与频谱',
        visualizer: '音频频谱',
        clock24h: '24小时制',
        showSeconds: '显示秒数',
        showTime: '显示时间',
        useJst: '使用日本时间 (JST)',
        timeOnTop: '时间置顶',
        lockClock: '锁定时钟',
        lockClockTitle: '即使其他面板隐藏也保持时钟边框与停靠位置（取消勾选可无边框自由拖动）',
        dateFormat: '日期格式',
        dateFormatTitle: '点击切换日期格式',
        weekdayOff: '关闭',
        addSongTitle: '添加自定义歌曲',
        addSongModalTitle: '添加自定义歌曲',
        addSongTitleLabel: '标题',
        addSongArtistLabel: '艺术家',
        addSongAudioLabel: '音频文件',
        addSongCoverLabel: '封面图片',
        addSongMvLabel: 'MV / 视频',
        addSongSrtLabel: '字幕 .srt/.lrc/.ass',
        addSongOptionalTag: '（可选）',
        addSongRequiredTag: '*',
        addSongNoFile: '未选择文件',
        addSongHint: '封面、MV (.webm) 和字幕 (.srt/.lrc/.ass) 均为可选项。未选音频时将使用 MV 自带音轨。字幕须包含语言后缀 (_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id)；逐字时间轴 .lrc/.ass 可精确同步演唱快慢（支持 UTF-8/UTF-16/Shift-JIS 及 [M]/[F]/[A]/[B]/[S1]-[S8] 标签）。',
        addSongSubmitBtn: '添加歌曲',
        editSongTitle: '编辑自定义歌曲',
        saveChangesBtn: '保存更改',
        keepCurrentFile: '当前文件（保留）',
        addBgBtn: '添加背景',
        addBgTitle: '添加自定义背景',
        errInvalidFile: '无效的文件。',
        errNotSrtFile: '“$1”不是 .srt/.lrc/.ass 字幕文件。',
        errSrtTooLarge: '“$1”超过最大字幕文件大小限制。',
        errSrtReadFailed: '无法读取“$1”。',
        errSrtNoCues: '“$1”中没有有效的 SRT 时间戳 (00:00:00,000 --> 00:00:00,000)。',
        addSongSrtSuffixHint: '_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id (最多 6 个)',
        errSrtMissingLang: '“$1”必须包含语言后缀 (_ja, _romaji, _en, _ko, _zh, _id)。',
        errSrtDuplicateLang: '已跳过“$1”：$2 字幕已添加（每种语言限 1 个）。',
        errSrtMaxFiles: '每首歌曲最多可添加 6 个字幕（每种语言 1 个）。',
        errUnsupportedAudio: '“$1”不是受支持的音频格式。',
        errAudioTooLarge: '“$1”超过最大音频文件大小 ($2 MB)。',
        errUnsupportedImage: '“$1”不是受支持的图片格式。',
        errImageTooLarge: '“$1”超过最大图片文件大小 ($2 MB)。',
        errUnsupportedVideo: '“$1”不是受支持的视频格式 (.webm)。',
        errVideoTooLarge: '“$1”超过最大 MV 视频文件大小 ($2 MB)。',
        errSaveSongFailed: '保存歌曲失败（请检查文件格式、大小限制或自定义歌曲数量上限）。',
        errCorruptAudio: '无法解码音频文件（音频流损坏或不受支持）。',
        errMvNoAudio: 'MV“$1”没有音轨。请另外添加音频文件。',
        errEmptyFile: '“$1”为空文件 (0 字节)。',
        errCorruptVideo: '无法解码 MV 视频“$1”（WebM 视频流损坏或不受支持）。',
        errMaxSongsReached: '已达到自定义歌曲数量上限 ($1 首)。',
        errMaxBgsReached: '已达到自定义背景数量上限 ($1 张)。',
        errStorageQuota: '存储空间已满：无法保存“$1”。请清理空间或删除未使用的自定义文件。',
        errSingleSongModalOnly: '此窗口一次仅支持添加 1 首歌曲。多首歌曲请直接拖放到播放列表。',
        addSongUsingMvAudio: '使用 MV 音频',
        presetsTitle: '预设',
        selectPreset: '选择预设',
        newPresetPlaceholder: '新预设名称...',
        loadBtn: '加载',
        saveNewBtn: '另存为',
        overwriteBtn: '覆盖',
        deleteBtn: '删除',
        creditsBtn: '致谢与信息',
        resetSettingsBtn: '重置',
        exportCustomBtn: '导出',
        exportCustomTitle: '导出自定义歌曲、背景、设置、预设与播放列表 (.spbackup)',
        importCustomBtn: '导入',
        importCustomTitle: '导入自定义备份 (.spbackup)',
        exportCustomEmpty: '没有可导出的自定义数据。',
        exportCustomDone: '已导出 $1 首歌曲、$2 张背景、$3 个预设、$4 个播放列表。',
        exportCustomFailed: '导出自定义备份失败。',
        exportBlockedWe: 'Wallpaper Engine 会阻止浏览器下载。请运行 Run_SongPlayer.bat 或在 Chrome/Edge 中导出。',
        importCustomDone: '已导入 $1 首歌曲、$2 张背景、$3 个预设、$5 个播放列表（跳过 $4 项）并恢复设置。',
        importCustomDoneNoSettings: '已导入 $1 首歌曲、$2 张背景、$3 个预设、$5 个播放列表（跳过 $4 项）。',
        importCustomInvalid: '无效或已损坏的 .spbackup 文件。',
        filePickerBlockedLocal: 'Wallpaper Engine 会阻止文件选择弹窗。请在 Chrome/Edge 中打开此网址上传，或在“在窗口中播放”里拖放文件。',
        filePickerBlockedWe: 'Wallpaper Engine 桌面模式会阻止文件选择弹窗。请使用“在窗口中播放”（拖放）、浏览器本地模式，或 WE 自定义文件夹设置。',
        importCustomProgress: '正在导入自定义备份...',
        clickToConfirm: '再次点击确认',
        creditsTitle: '制作与鸣谢',
        creditOriginal: '原作基础制作',
        creditUpgraded: '升级与维护',
        creditSongsMvs: '歌曲与大部分 MV',
        creditMeltMv: 'Melt MV',
        creditRayMv: 'ray MV',
        creditSpecialThanks: '特别鸣谢',
        creditKaraokeTiming: '卡拉OK时间轴 (CC-BY-SA 4.0)',
        creditKaraokeAuthors: '作者: Azurys, HayatoKurokami, natsumi, Nemesise, Rinchama, Sodachi, TACHYON（时间轴已适配）',
        creditIcons: '图标 (CC BY 4.0 / OFL 1.1 / MIT)',
        creditRefNote: '韩语翻译参考: 레무0_0, kairan',
        creditDisclaimer1: '本壁纸仅供非商业粉丝自制用途。',
        creditDisclaimer2: '音乐、视频及原作的全部版权均归各自创作者所有。',
        copiedToast: '✔ 已复制!',
        daysShort: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
        daysFull: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'],
        monthsShort: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
    },
    id: {
        togglePlayer: 'Tampilkan/Sembunyikan Pemutar',
        settingsPresets: 'Pengaturan & Preset',
        toggleSubtitles: 'Tampilkan/Sembunyikan Subtitel',
        prevTrack: 'Lagu Sebelumnya',
        playPause: 'Putar / Jeda',
        nextTrack: 'Lagu Berikutnya',
        shuffleOn: 'Acak: Aktif',
        shuffleOff: 'Acak: Nonaktif',
        repeatAllTitle: 'Ulangi Semua',
        repeatOneTitle: 'Ulangi Satu Lagu',
        muteUnmute: 'Bisukan / Suarakan',
        selectAll: 'Pilih Semua',
        switchPlaylists: 'Ganti atau Kelola Playlist',
        createNewPlaylist: 'Buat Playlist Baru',
        newPlaylist: 'Playlist Baru',
        newPlaylistPlaceholder: 'Nama playlist baru...',
        renamePlaylistPlaceholder: 'Ubah nama playlist...',
        savePlaylistNameTitle: 'Simpan Nama Playlist',
        addPlaylistTitle: 'Tambah Playlist',
        saveBtn: 'Simpan',
        cancelBtn: 'Batal',
        plLangJa: 'Judul Lagu Jepang',
        plLangRo: 'Judul Lagu Romaji',
        plLangEn: 'Judul Lagu Inggris',
        plLangKo: 'Judul Lagu Korea',
        plLangZh: 'Judul Lagu Mandarin',
        plLangId: 'Judul Lagu Indonesia',
        defaultPlaylistName: 'Daftar Putar',
        renamePrefix: 'Ubah nama ',
        deletePrefix: 'Hapus ',
        presetPower: 'Performa (Disarankan)',
        presetEfficient: 'Hemat Daya (Super Ringan)',
        presetMvCinema: 'Sinema MV',
        oskClear: 'Hapus',
        oskSpace: 'Spasi',
        oskSave: 'Simpan',
        searchSongsPlaceholder: 'Cari lagu...',
        noMatchingSongs: 'Tidak ada lagu yang cocok',
        customTrackTitle: 'Trek Audio Kustom',
        customTrackArtist: 'Berkas Lokal',
        removeSongTitle: 'Hapus Lagu',
        restoreSongsLabel: 'Pulihkan',
        removeBgTitle: 'Hapus Latar',
        restoreBgsLabel: 'Pulihkan Latar',
        confirmDeleteTitle: 'Konfirmasi Hapus',
        confirmDeleteSong: 'Hapus "$1" dari playlist?',
        confirmDeleteBg: 'Hapus gambar latar ini?',
        confirmDeleteSongHint: 'Lagu yang dihapus dapat dipulihkan kapan saja melalui tombol Pulihkan di bagian bawah playlist.',
        confirmDeleteBgHint: 'Gambar latar yang dihapus dapat dipulihkan kapan saja melalui tombol Pulihkan Latar di Pengaturan.',
        confirmDeleteYes: 'Hapus',
        restoreSongsModalTitle: 'Pulihkan Lagu yang Dihapus',
        restoreBgsModalTitle: 'Pulihkan Latar yang Dihapus',
        restoreAllBtn: 'Pulihkan Semua',
        emptyBinBtn: 'Hapus Permanen Semua',
        hideAllPermBtn: 'Sembunyikan Permanen Semua',
        clearBinMixedBtn: 'Hapus / Sembunyikan Semua',
        confirmPermDeleteTitle: 'Konfirmasi Hapus Permanen',
        confirmPermDeleteYes: 'Hapus Permanen',
        confirmHidePermTitle: 'Konfirmasi Sembunyikan Permanen',
        confirmHidePermYes: 'Sembunyikan Permanen',
        confirmEmptyBinTitle: 'Konfirmasi Kosongkan Sampah',
        confirmEmptyBinYes: 'Konfirmasi',
        confirmRestoreTitle: 'Konfirmasi Pulihkan Semua',
        confirmRestoreAllSongs: 'Pulihkan semua $1 lagu dari kotak sampah?',
        confirmRestoreAllBgs: 'Pulihkan semua $1 latar dari kotak sampah?',
        confirmRestoreAllHint: 'Semua item yang dihapus akan kembali ke daftar aktif.',
        restoreSingleTitle: 'Pulihkan item ini',
        permDeleteSingleTitle: 'Hapus permanen',
        hidePermSingleTitle: 'Sembunyikan permanen',
        confirmPermDeleteItem: 'Hapus permanen "$1" dari penyimpanan?',
        confirmHidePermItem: 'Sembunyikan "$1" secara permanen?',
        confirmEmptyBinSongs: 'Hapus permanen semua $1 lagu unggahan?',
        confirmEmptyBinBgs: 'Hapus permanen semua $1 latar unggahan?',
        confirmHideAllSongs: 'Sembunyikan permanen semua $1 lagu?',
        confirmHideAllBgs: 'Sembunyikan permanen semua $1 latar?',
        confirmEmptyBinMixedSongs: 'Hapus permanen $1 lagu unggahan dan sembunyikan permanen $2 lagu bawaan/folder?',
        confirmEmptyBinMixedBgs: 'Hapus permanen $1 latar unggahan dan sembunyikan permanen $2 latar bawaan/folder?',
        confirmPermDeleteHint: 'Menghapus permanen salinan unggahan dari penyimpanan wallpaper. Tindakan ini tidak dapat dibatalkan.',
        confirmHidePermHint: 'File asli di PC atau paket wallpaper tidak akan dihapus. Gunakan Reset untuk menampilkannya lagi.',
        confirmResetTitle: 'Reset',
        confirmResetMsg: 'Pilih bagian yang ingin direset:',
        confirmResetOptSettingsTitle: 'Pengaturan & Item Tersembunyi',
        confirmResetOptSettingsDesc: 'Tata letak, latar, subtitel, jam, visualizer, audio, Keranjang Pulihkan & item disembunyikan permanen.',
        confirmResetOptPlaylistsTitle: 'Playlist Kustom & Pilihan Lagu',
        confirmResetOptPlaylistsDesc: 'Semua playlist kustom dan centang pilihan lagu.',
        confirmResetOptPresetsTitle: 'Preset Tersimpan',
        confirmResetOptPresetsDesc: 'Semua preset simpanan pengguna. Preset bawaan tetap aman.',
        confirmResetOptMediaTitle: 'Lagu & Latar Unggahan',
        confirmResetOptMediaDesc: 'Hapus permanen lagu, MV, sampul, subtitel & latar unggahan dari penyimpanan wallpaper. Berguna untuk menghemat ruang atau sebelum berhenti berlangganan.',
        confirmResetOptMediaCount: '$1 lagu, $2 latar',
        confirmResetKeptHeading: 'Selalu aman:',
        confirmResetKeptPcFiles: 'File asli di Folder Kustom PC Anda',
        confirmResetHint: 'Konfirmasi ganda: klik Reset di bawah, lalu klik sekali lagi untuk konfirmasi.',
        confirmResetNoneSelected: 'Pilih minimal satu opsi untuk direset.',
        confirmResetYes: 'Reset',
        resetDoneToast: 'Reset selesai.',
        resetPartialErrorToast: 'Reset selesai, tetapi $1 item gagal dihapus dari disk.',
        confirmImportTitle: 'Impor Cadangan',
        confirmImportMsg: 'Gabungkan cadangan ini ke pustaka Anda?',
        confirmImportWillHeading: 'Isi cadangan (digabung dengan aman):',
        confirmImportCounts: '$1 lagu, $2 latar, $3 preset, $4 playlist',
        confirmImportMergeRule: 'Duplikat persis akan dilewati; file berbeda dengan nama sama disimpan sebagai _2.',
        confirmImportPlaylistsRule: 'Playlist, preset & item tersembunyi yang ada tetap disimpan dan digabung (tidak menimpa).',
        confirmImportApplySettings: 'Timpa juga pengaturan wallpaper (tata letak, mode/filter latar, jam, visualisator, volume, bahasa UI, dan tampilan subtitel seperti bahasa, furigana, karaoke & warna penyanyi — tidak mengubah file lirik lagu)',
        confirmImportYes: 'Impor',
        addSongDefaultBgLabel: 'Latar Default',
        errDuplicateSong: 'Lagu yang persis sama sudah ada di perpustakaan ("$1").',
        errDuplicateTitle: 'Lagu bawaan lain sudah menggunakan judul "$1".',
        errDeleteFailed: 'Gagal menghapus item. Silakan coba lagi.',
        confirmEmptyBinMixedHint: 'Salinan unggahan akan dihapus permanen. File bawaan dan folder PC tidak dihapus dan dapat ditampilkan lagi lewat Reset.',
        doneBtn: 'Selesai',
        noDeletedItems: 'Tidak ada item yang dihapus.',
        totalSelectedTime: 'Total Durasi Terpilih',
        subLangJa: 'Subtitel Jepang',
        subLangRo: 'Subtitel Romaji',
        subLangEn: 'Subtitel Inggris',
        subLangKo: 'Subtitel Korea',
        subLangZh: 'Subtitel Mandarin',
        subLangId: 'Subtitel Indonesia',
        subStack: 'Susun',
        subSplit: 'Bagi',
        subStackTitle: 'Subtitel Bertumpuk (maks. 2 bahasa)',
        subSplitTitle: 'Subtitel Berdampingan (maks. 2 bahasa)',
        bgTitle: 'Latar Belakang',
        bgMvFull: 'MV (Layar Penuh)',
        bgMvSmall: 'MV (Jendela Kecil)',
        bgImage: 'Gambar',
        bgSize: 'Ukuran Latar',
        bgXOffset: 'Posisi X Latar',
        bgYOffset: 'Posisi Y Latar',
        bgMouseAnim: 'Animasi Mouse Latar',
        filterTitle: 'FILTER',
        brightness: 'Kecerahan',
        saturation: 'Saturasi',
        contrast: 'Kontras',
        blur: 'Buram',
        selectBgTitle: 'Pilih Gambar Latar',
        useSongDefault: 'Gunakan Bawaan Lagu',
        slideshow: 'Tayangan Slide',
        slideshowTitle: 'Putar otomatis semua gambar latar secara berurutan',
        everyLabel: 'Setiap',
        layoutTitle: 'Tata Letak',
        showRuby: 'Tampilkan Ruby',
        karaokeWipe: 'Efek Karaoke',
        karaokeWipeTitle: 'Mengisi lirik mengikuti tempo vokal penyanyi',
        singerColors: 'Warna Penyanyi',
        singerColorsTitle: 'Beri warna berbeda tiap penyanyi pada lagu duet & grup',
        mirrorLayout: 'Balik Tata Letak',
        centerVertically: 'Tengahkan Vertikal',
        layoutX: 'Posisi X Tata Letak',
        layoutY: 'Posisi Y Tata Letak',
        globalX: 'Posisi Global X',
        globalY: 'Posisi Global Y',
        smallMvX: 'Posisi X MV Kecil',
        smallMvY: 'Posisi Y MV Kecil',
        smallMvSize: 'Ukuran MV Kecil',
        clockVisTitle: 'Jam & Visualizer',
        visualizer: 'Visualizer',
        clock24h: 'Format 24 Jam',
        showSeconds: 'Tampilkan Detik',
        showTime: 'Tampilkan Waktu',
        useJst: 'Gunakan JST (Tokyo)',
        timeOnTop: 'Waktu di Atas',
        lockClock: 'Kunci Jam',
        lockClockTitle: 'Tetap tampilkan bingkai dan posisi jam terpasang meski panel lain tersembunyi (hapus centang agar tanpa bingkai dan bisa digeser)',
        dateFormat: 'Format Tanggal',
        dateFormatTitle: 'Klik untuk mengubah format tanggal',
        weekdayOff: 'Mati',
        addSongTitle: 'Tambah Lagu Kustom',
        addSongModalTitle: 'Tambah Lagu Kustom',
        addSongTitleLabel: 'Judul',
        addSongArtistLabel: 'Artis',
        addSongAudioLabel: 'Berkas Audio',
        addSongCoverLabel: 'Sampul',
        addSongMvLabel: 'MV / Video',
        addSongSrtLabel: 'Subtitel .srt/.lrc/.ass',
        addSongOptionalTag: '(Opsional)',
        addSongRequiredTag: '*',
        addSongNoFile: 'Belum dipilih',
        addSongHint: 'Sampul, MV (.webm), dan subtitel (.srt/.lrc/.ass) opsional. Tanpa audio, audio MV yang dipakai. Subtitel wajib akhiran bahasa (_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id); .lrc/.ass dengan waktu per kata menyinkronkan tempo vokal secara presisi (UTF-8/UTF-16/Shift-JIS; tag penyanyi [M]/[F]/[A]/[B]/[S1]-[S8] opsional).',
        addSongSubmitBtn: 'Tambah Lagu',
        editSongTitle: 'Edit Lagu Kustom',
        saveChangesBtn: 'Simpan Perubahan',
        keepCurrentFile: 'File saat ini (pertahankan)',
        addBgBtn: 'Tambah Latar',
        addBgTitle: 'Tambah Gambar Latar Kustom',
        errInvalidFile: 'Berkas tidak valid.',
        errNotSrtFile: '"$1" bukan berkas subtitel .srt, .lrc, atau .ass.',
        errSrtTooLarge: '"$1" melebihi ukuran maksimum subtitel.',
        errSrtReadFailed: 'Tidak dapat membaca "$1".',
        errSrtNoCues: '"$1" tidak memiliki stempel waktu SRT yang valid (00:00:00,000 --> 00:00:00,000).',
        addSongSrtSuffixHint: '_ja/_jp, _romaji/_ro, _en, _ko/_kr, _zh/_cn, _id (maks 6)',
        errSrtMissingLang: '"$1" harus memiliki akhiran kode bahasa (_ja, _romaji, _en, _ko, _zh, _id).',
        errSrtDuplicateLang: '"$1" dilewati: subtitel $2 sudah terpasang (maks 1 per bahasa).',
        errSrtMaxFiles: 'Maksimal 6 file subtitel (1 per bahasa) per lagu.',
        errUnsupportedAudio: '"$1" bukan format audio yang didukung.',
        errAudioTooLarge: '"$1" melebihi ukuran maksimum audio ($2 MB).',
        errUnsupportedImage: '"$1" bukan format gambar yang didukung.',
        errImageTooLarge: '"$1" melebihi ukuran maksimum gambar ($2 MB).',
        errUnsupportedVideo: '"$1" bukan format video yang didukung (.webm).',
        errVideoTooLarge: '"$1" melebihi ukuran maksimum video MV ($2 MB).',
        errSaveSongFailed: 'Gagal menyimpan lagu (periksa format berkas, batas ukuran, atau batas jumlah lagu kustom).',
        errCorruptAudio: 'Tidak dapat mendekode berkas audio (berkas rusak atau aliran audio tidak didukung).',
        errMvNoAudio: 'MV "$1" tidak memiliki trek audio. Tambahkan berkas audio terpisah.',
        errEmptyFile: '"$1" kosong (0 byte).',
        errCorruptVideo: 'Tidak dapat mendekode video MV "$1" (berkas rusak atau aliran video WebM tidak didukung).',
        errMaxSongsReached: 'Batas maksimum lagu kustom ($1) tercapai.',
        errMaxBgsReached: 'Batas maksimum latar kustom ($1) tercapai.',
        errStorageQuota: 'Penyimpanan penuh: tidak dapat menyimpan "$1". Kosongkan ruang atau hapus berkas kustom.',
        errSingleSongModalOnly: 'Hanya 1 lagu dapat ditambahkan di sini. Seret banyak lagu langsung ke Daftar Putar.',
        addSongUsingMvAudio: 'Memakai audio dari MV',
        presetsTitle: 'Preset',
        selectPreset: 'Pilih Preset',
        newPresetPlaceholder: 'Nama preset baru...',
        loadBtn: 'Muat',
        saveNewBtn: 'Simpan Baru',
        overwriteBtn: 'Timpa',
        deleteBtn: 'Hapus',
        creditsBtn: 'Kredit',
        resetSettingsBtn: 'Reset',
        exportCustomBtn: 'Ekspor',
        exportCustomTitle: 'Ekspor lagu, background, pengaturan, preset & playlist kustom (.spbackup)',
        importCustomBtn: 'Impor',
        importCustomTitle: 'Impor cadangan kustom (.spbackup)',
        exportCustomEmpty: 'Tidak ada data kustom untuk diekspor.',
        exportCustomDone: 'Mengekspor $1 lagu, $2 background, $3 preset, $4 playlist.',
        exportCustomFailed: 'Gagal mengekspor cadangan kustom.',
        exportBlockedWe: 'Wallpaper Engine memblokir unduhan browser. Jalankan Run_SongPlayer.bat atau ekspor lewat Chrome/Edge.',
        importCustomDone: 'Mengimpor $1 lagu, $2 background, $3 preset, $5 playlist ($4 dilewati) + pengaturan.',
        importCustomDoneNoSettings: 'Mengimpor $1 lagu, $2 background, $3 preset, $5 playlist ($4 dilewati).',
        importCustomInvalid: 'File .spbackup tidak valid atau rusak.',
        filePickerBlockedLocal: 'Wallpaper Engine memblokir popup pilih file. Buka URL ini di Chrome/Edge untuk unggah, atau seret & lepas file di Play in Window.',
        filePickerBlockedWe: 'Wallpaper Engine memblokir popup pilih file di desktop. Gunakan Play in Window (seret & lepas), Mode Lokal di browser, atau pengaturan Folder Kustom WE.',
        importCustomProgress: 'Mengimpor cadangan kustom...',
        clickToConfirm: 'Klik lagi untuk konfirmasi',
        creditsTitle: 'Kredit',
        creditOriginal: 'Basis Asli Dibuat oleh',
        creditUpgraded: 'Ditingkatkan & Dikelola oleh',
        creditSongsMvs: 'Lagu & Sebagian Besar MV',
        creditMeltMv: 'MV Melt',
        creditRayMv: 'MV ray',
        creditSpecialThanks: 'Terima Kasih Khusus',
        creditKaraokeTiming: 'Pewaktuan Karaoke (CC-BY-SA 4.0)',
        creditKaraokeAuthors: 'Pembuat: Azurys, HayatoKurokami, natsumi, Nemesise, Rinchama, Sodachi, TACHYON (waktu diadaptasi)',
        creditIcons: 'Ikon (CC BY 4.0 / OFL 1.1 / MIT)',
        creditRefNote: 'Referensi Terjemahan Korea: 레무0_0, kairan',
        creditDisclaimer1: 'Wallpaper ini dibuat khusus untuk tujuan non-komersial dan karya penggemar.',
        creditDisclaimer2: 'Seluruh hak cipta musik, video, dan karya asli adalah milik masing-masing penciptanya.',
        copiedToast: '✔ Tersalin!',
        daysShort: ['MIN', 'SEN', 'SEL', 'RAB', 'KAM', 'JUM', 'SAB'],
        daysFull: ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'],
        monthsShort: ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
    }
});

let uiLanguage = 'en';
const oskRefreshers = [];

function t(key, fallback = '') {
    const pack = I18N_STRINGS[uiLanguage] || I18N_STRINGS.en;
    return pack[key] || I18N_STRINGS.en[key] || fallback;
}

let _confirmDeleteResolve = null;
let _confirmDoubleStep = false;
let _confirmArmed = false;
let _confirmReturnFocusEl = null;
let _lastConfirmOptionChecked = false;
let _lastConfirmCheckedMap = {};
let _confirmYesDefaultLabel = '';
let _confirmHasCheckboxes = false;
let _confirmDefaultHint = '';
let _dismissedConfirmOnEvent = null;
let _dismissedRestoreOnEvent = null;
let _dismissedAddSongOnEvent = null;

function getLastConfirmOptionChecked() {
    return _lastConfirmOptionChecked;
}

function getLastConfirmCheckedMap() {
    return { ..._lastConfirmCheckedMap };
}

function updateConfirmChecklistState() {
    if (!confirmDeleteDetails) return;
    const boxes = Array.from(confirmDeleteDetails.querySelectorAll('input[type="checkbox"][data-confirm-check-id]'));
    if (!_confirmHasCheckboxes || boxes.length === 0) return;
    const anyChecked = boxes.some((b) => b.checked);
    if (confirmDeleteYes) {
        confirmDeleteYes.disabled = !anyChecked;
        if (_confirmArmed) {
            _confirmArmed = false;
            confirmDeleteYes.classList.remove('is-armed');
            const span = confirmDeleteYes.querySelector('span');
            if (span) span.textContent = _confirmYesDefaultLabel;
            else confirmDeleteYes.textContent = _confirmYesDefaultLabel;
        }
    }
    if (confirmDeleteHint) {
        const hintText = anyChecked
            ? _confirmDefaultHint
            : t('confirmResetNoneSelected', 'Select at least one option to reset.');
        confirmDeleteHint.textContent = hintText;
        confirmDeleteHint.style.display = hintText ? 'block' : 'none';
    }
}

function renderConfirmDetails(details, checkboxes = null) {
    if (!confirmDeleteDetails) return false;
    confirmDeleteDetails.replaceChildren();
    confirmDeleteDetails.scrollTop = 0;
    const hasCheckboxes = Array.isArray(checkboxes) && checkboxes.length > 0;
    const hasDetails = Array.isArray(details) && details.length > 0;
    if (!hasCheckboxes && !hasDetails) {
        confirmDeleteDetails.style.display = 'none';
        return false;
    }
    let hasContent = false;
    if (hasCheckboxes) {
        const listEl = document.createElement('div');
        listEl.className = 'confirm-checklist';
        for (const item of checkboxes) {
            if (!item || !item.id || !item.label) continue;
            hasContent = true;
            const row = document.createElement('label');
            row.className = `confirm-check-item${item.tone === 'danger' ? ' is-danger' : ''}`;
            const chk = document.createElement('input');
            chk.type = 'checkbox';
            chk.checked = Boolean(item.checked);
            chk.setAttribute('data-confirm-check-id', String(item.id));
            chk.addEventListener('change', updateConfirmChecklistState);

            const textWrap = document.createElement('span');
            textWrap.className = 'confirm-check-text';
            const titleEl = document.createElement('span');
            titleEl.className = 'confirm-check-title';
            titleEl.textContent = String(item.label);
            textWrap.appendChild(titleEl);
            if (item.desc) {
                const descEl = document.createElement('span');
                descEl.className = 'confirm-check-desc';
                descEl.textContent = String(item.desc);
                textWrap.appendChild(descEl);
            }
            row.appendChild(chk);
            row.appendChild(textWrap);
            listEl.appendChild(row);
        }
        if (listEl.childElementCount > 0) {
            confirmDeleteDetails.appendChild(listEl);
        }
    }
    for (const group of (Array.isArray(details) ? details : [])) {
        if (!group || !Array.isArray(group.items) || group.items.length === 0) continue;
        hasContent = true;
        const groupEl = document.createElement('div');
        groupEl.className = 'confirm-details-group';
        if (group.heading) {
            const headingEl = document.createElement('div');
            const toneClass = group.tone === 'safe' ? 'is-safe' : 'is-danger';
            headingEl.className = `confirm-details-heading ${toneClass}`;
            const iconEl = document.createElement('i');
            iconEl.className = group.tone === 'safe' ? 'fas fa-shield-alt' : 'fas fa-exclamation-triangle';
            iconEl.setAttribute('aria-hidden', 'true');
            const spanEl = document.createElement('span');
            spanEl.textContent = String(group.heading);
            headingEl.appendChild(iconEl);
            headingEl.appendChild(spanEl);
            groupEl.appendChild(headingEl);
        }
        const ul = document.createElement('ul');
        ul.className = 'confirm-details-list';
        for (const itemText of group.items) {
            const li = document.createElement('li');
            li.textContent = String(itemText);
            ul.appendChild(li);
        }
        groupEl.appendChild(ul);
        confirmDeleteDetails.appendChild(groupEl);
    }
    confirmDeleteDetails.style.display = hasContent ? 'flex' : 'none';
    return hasContent;
}

function showDeleteConfirm(opts) {
    if (_confirmDeleteResolve) {
        const prev = _confirmDeleteResolve;
        _confirmDeleteResolve = null;
        prev(false);
    }
    const isObjKeepRestore = typeof opts === 'object' && opts !== null && Boolean(opts.keepRestoreOpen);
    if (!isObjKeepRestore) closeRestoreModal();
    creditModal?.classList.remove('show');
    if (addSongModal?.classList.contains('show') && typeof closeAddSongModal === 'function') closeAddSongModal();
    return new Promise((resolve) => {
        if (!confirmDeleteModal) { resolve(true); return; }
        _confirmDeleteResolve = resolve;
        const isObj = typeof opts === 'object' && opts !== null;
        const message = isObj ? (opts.message || '') : String(opts || '');
        const title = isObj ? (opts.title || '') : '';
        const sub = isObj ? (opts.sub || '') : '';
        const rawThumb = isObj ? (opts.thumb || '') : '';
        const thumb = sanitizeDisplayImgUrl(rawThumb);
        const isBg = Boolean(isObj && opts.isBg);
        const hint = isObj ? (opts.hint || '') : '';
        const variant = isObj ? (opts.variant || 'remove') : 'remove';
        const isRestore = variant === 'restore';
        const isHide = variant === 'hide';
        const isPermDelete = variant === 'perm-delete';
        const isMixedBin = variant === 'mixed-bin';
        const isReset = variant === 'reset';
        const isImport = variant === 'import';

        _confirmArmed = false;
        _confirmDoubleStep = Boolean(isObj && opts.doubleConfirm);
        _lastConfirmOptionChecked = false;
        _lastConfirmCheckedMap = {};
        _confirmDefaultHint = hint;
        _confirmReturnFocusEl = (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement)
            ? document.activeElement
            : null;
        if (confirmDeleteYes) {
            confirmDeleteYes.classList.remove('is-armed');
            confirmDeleteYes.disabled = false;
        }

        let yesLabel = t('confirmDeleteYes', 'Delete');
        let titleText = t('confirmDeleteTitle', 'Confirm Removal');
        let headerIconClass = 'fas fa-trash-alt';
        if (isRestore) {
            yesLabel = t('restoreAllBtn', 'Restore All');
            titleText = t('confirmRestoreTitle', 'Confirm Restore All');
            headerIconClass = 'fas fa-undo';
        } else if (isImport) {
            yesLabel = t('confirmImportYes', 'Import');
            titleText = t('confirmImportTitle', 'Import Backup');
            headerIconClass = 'fas fa-file-import';
        } else if (isReset) {
            yesLabel = t('confirmResetYes', 'Reset');
            titleText = t('confirmResetTitle', 'Reset');
            headerIconClass = 'fas fa-undo';
        } else if (isHide) {
            yesLabel = t('confirmHidePermYes', 'Hide Permanently');
            titleText = t('confirmHidePermTitle', 'Confirm Hide Permanently');
            headerIconClass = 'fas fa-eye-slash';
        } else if (isPermDelete) {
            yesLabel = t('confirmPermDeleteYes', 'Delete Permanently');
            titleText = t('confirmPermDeleteTitle', 'Confirm Permanent Delete');
        } else if (isMixedBin) {
            yesLabel = t('confirmEmptyBinYes', 'Confirm');
            titleText = t('confirmEmptyBinTitle', 'Confirm Clear Bin');
        }

        confirmDeleteModal.classList.toggle('is-restore', isRestore || isImport);
        const headerIcon = confirmDeleteModal.querySelector('.confirm-delete-icon-wrap i');
        if (headerIcon) headerIcon.className = headerIconClass;
        confirmDeleteModal.setAttribute('aria-label', titleText);

        if (confirmDeleteTitle) confirmDeleteTitle.textContent = titleText;
        if (confirmDeleteMsg) confirmDeleteMsg.textContent = message;
        const checkboxesCfg = isObj && Array.isArray(opts.checkboxes) ? opts.checkboxes : null;
        _confirmHasCheckboxes = Boolean(checkboxesCfg && checkboxesCfg.length > 0);
        const hasDetails = renderConfirmDetails(isObj ? opts.details : null, checkboxesCfg);
        confirmDeleteModal.classList.toggle('has-details', hasDetails);
        if (hasDetails) confirmDeleteModal.setAttribute('aria-describedby', 'confirm-delete-details');
        else confirmDeleteModal.removeAttribute('aria-describedby');

        if (confirmDeleteOptionRow && confirmDeleteOptionChk && confirmDeleteOptionLabel) {
            const optCfg = isObj && opts.optionCheckbox && typeof opts.optionCheckbox === 'object' ? opts.optionCheckbox : null;
            if (optCfg && typeof optCfg.label === 'string' && optCfg.label.trim()) {
                confirmDeleteOptionLabel.textContent = optCfg.label;
                confirmDeleteOptionChk.checked = Boolean(optCfg.checked);
                confirmDeleteOptionRow.style.display = 'flex';
            } else {
                confirmDeleteOptionRow.style.display = 'none';
                confirmDeleteOptionChk.checked = false;
                confirmDeleteOptionLabel.textContent = '';
            }
        }

        if (confirmDeleteHint) {
            confirmDeleteHint.textContent = hint;
            confirmDeleteHint.style.display = hint ? 'block' : 'none';
        }

        if (confirmDeletePreview) {
            if (thumb || title) {
                confirmDeletePreview.style.display = 'flex';
                if (confirmPreviewThumb) {
                    if (thumb) {
                        confirmPreviewThumb.onerror = () => { confirmPreviewThumb.style.display = 'none'; };
                        confirmPreviewThumb.src = encodeRelativeAssetUrl(thumb);
                        confirmPreviewThumb.style.display = 'block';
                        confirmPreviewThumb.classList.toggle('is-bg', isBg);
                    } else {
                        confirmPreviewThumb.style.display = 'none';
                    }
                }
                if (confirmPreviewTitle) confirmPreviewTitle.textContent = title;
                if (confirmPreviewSub) {
                    confirmPreviewSub.textContent = sub;
                    confirmPreviewSub.style.display = sub ? 'block' : 'none';
                }
            } else {
                confirmDeletePreview.style.display = 'none';
            }
        }

        _confirmYesDefaultLabel = yesLabel;
        if (confirmDeleteYes) {
            const yesIcon = confirmDeleteYes.querySelector('i');
            if (yesIcon) yesIcon.className = headerIconClass;
            const span = confirmDeleteYes.querySelector('span');
            if (span) span.textContent = yesLabel;
            else confirmDeleteYes.textContent = yesLabel;
        }
        if (_confirmHasCheckboxes) updateConfirmChecklistState();
        if (confirmDeleteNo) {
            const span = confirmDeleteNo.querySelector('span');
            if (span) span.textContent = t('cancelBtn', 'Cancel');
            else confirmDeleteNo.textContent = t('cancelBtn', 'Cancel');
        }
        confirmDeleteModal.classList.add('show');
        if (typeof confirmDetailsScrollbarCtrl !== 'undefined' && confirmDetailsScrollbarCtrl) {
            requestAnimationFrame(() => confirmDetailsScrollbarCtrl.update());
            setTimeout(() => confirmDetailsScrollbarCtrl.update(), 260);
        }
        if (confirmDeleteNo && typeof confirmDeleteNo.focus === 'function') {
            try { confirmDeleteNo.focus({ preventScroll: true }); } catch {}
        }
    });
}

function closeDeleteConfirm(result) {
    _lastConfirmOptionChecked = Boolean(result && confirmDeleteOptionChk && confirmDeleteOptionRow && confirmDeleteOptionRow.style.display !== 'none' && confirmDeleteOptionChk.checked);
    const checkedMap = {};
    if (result && confirmDeleteDetails) {
        confirmDeleteDetails.querySelectorAll('input[type="checkbox"][data-confirm-check-id]').forEach((chk) => {
            const id = chk.getAttribute('data-confirm-check-id');
            if (id) checkedMap[id] = Boolean(chk.checked);
        });
    }
    _lastConfirmCheckedMap = checkedMap;
    _confirmDoubleStep = false;
    _confirmArmed = false;
    _confirmHasCheckboxes = false;
    _confirmYesDefaultLabel = '';
    _confirmDefaultHint = '';
    if (confirmDeleteYes) {
        confirmDeleteYes.classList.remove('is-armed');
        confirmDeleteYes.disabled = false;
    }
    if (confirmDeleteModal) {
        confirmDeleteModal.classList.remove('show', 'has-details');
        confirmDeleteModal.removeAttribute('aria-describedby');
    }
    if (confirmDeleteOptionRow && confirmDeleteOptionChk && confirmDeleteOptionLabel) {
        confirmDeleteOptionRow.style.display = 'none';
        confirmDeleteOptionChk.checked = false;
        confirmDeleteOptionLabel.textContent = '';
    }
    if (confirmDeleteDetails) {
        confirmDeleteDetails.style.display = 'none';
        confirmDeleteDetails.replaceChildren();
    }
    if (confirmPreviewThumb) {
        confirmPreviewThumb.onerror = null;
        confirmPreviewThumb.removeAttribute('src');
    }
    const returnEl = _confirmReturnFocusEl;
    _confirmReturnFocusEl = null;
    if (returnEl && returnEl.isConnected && typeof returnEl.focus === 'function') {
        try { returnEl.focus({ preventScroll: true }); } catch {}
    }
    setTimeout(() => { _dismissedConfirmOnEvent = null; }, 0);
    if (_confirmDeleteResolve) {
        const cb = _confirmDeleteResolve;
        _confirmDeleteResolve = null;
        cb(result);
    }
}

if (confirmDeleteYes) {
    confirmDeleteYes.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirmDeleteYes.disabled) return;
        if (_confirmDoubleStep && !_confirmArmed) {
            _confirmArmed = true;
            confirmDeleteYes.classList.add('is-armed');
            const armedText = t('clickToConfirm', 'Click again to confirm');
            const span = confirmDeleteYes.querySelector('span');
            if (span) span.textContent = armedText;
            else confirmDeleteYes.textContent = armedText;
            return;
        }
        closeDeleteConfirm(true);
    });
}
if (confirmDeleteNo) confirmDeleteNo.addEventListener('click', (e) => { e.stopPropagation(); closeDeleteConfirm(false); });
if (confirmDeleteModal) confirmDeleteModal.addEventListener('click', (e) => { e.stopPropagation(); });
document.addEventListener('click', (e) => {
    if (
        confirmDeleteModal?.classList.contains('show') &&
        !confirmDeleteModal.contains(e.target) &&
        !e.target.closest('.pl-delete-btn') &&
        !e.target.closest('.bg-delete-btn') &&
        !e.target.closest('.restore-perm-delete-btn') &&
        !e.target.closest('#empty-bin-btn') &&
        !e.target.closest('#restore-all-btn') &&
        !e.target.closest('#reset-settings-btn')
    ) {
        e.preventDefault();
        e.stopPropagation();
        _dismissedConfirmOnEvent = e;
        closeDeleteConfirm(false);
    }
}, true);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
        const activeModal = [confirmDeleteModal, addSongModal, restoreModal, creditModal]
            .find((m) => m && m.classList.contains('show'));
        if (activeModal) {
            const focusables = Array.from(activeModal.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'))
                .filter((el) => el.offsetParent !== null);
            if (focusables.length > 0) {
                const first = focusables[0];
                const last = focusables[focusables.length - 1];
                if (e.shiftKey && (document.activeElement === first || !activeModal.contains(document.activeElement))) {
                    e.preventDefault();
                    last.focus({ preventScroll: true });
                } else if (!e.shiftKey && (document.activeElement === last || !activeModal.contains(document.activeElement))) {
                    e.preventDefault();
                    first.focus({ preventScroll: true });
                }
            } else {
                e.preventDefault();
            }
            return;
        }
    }
    if (e.key === 'Escape' && confirmDeleteModal?.classList.contains('show')) {
        e.preventDefault();
        e.stopPropagation();
        closeDeleteConfirm(false);
    }
});

let currentRestoreMode = 'songs';
let _restoreReturnFocusEl = null;

function openRestoreModal(mode = 'songs') {
    closeDeleteConfirm(false);
    if (typeof closeAddSongModal === 'function') closeAddSongModal();
    creditModal?.classList.remove('show');
    currentRestoreMode = mode;
    if (!restoreModal) return;
    _restoreReturnFocusEl = (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) ? document.activeElement : null;
    renderRestoreModal();
    restoreModal.classList.add('show');
    if (closeRestoreModalBtn && typeof closeRestoreModalBtn.focus === 'function') {
        try { closeRestoreModalBtn.focus({ preventScroll: true }); } catch {}
    }
}

function closeRestoreModal() {
    const wasOpen = Boolean(restoreModal && restoreModal.classList.contains('show'));
    if (restoreModal) restoreModal.classList.remove('show');
    if (wasOpen) {
        const ret = _restoreReturnFocusEl;
        _restoreReturnFocusEl = null;
        if (ret && ret.isConnected && typeof ret.focus === 'function') {
            try { ret.focus({ preventScroll: true }); } catch {}
        }
    }
}

function findBgByBinKey(binKey) {
    if (!binKey) return { canonicalIdx: -1, bgObj: null };
    const canonicalIdx = availableBackgrounds.findIndex((b, idx) => idx >= 1 && getBgBinKey(b) === binKey);
    return { canonicalIdx, bgObj: canonicalIdx >= 0 ? availableBackgrounds[canonicalIdx] : null };
}

function normalizeLegacyBgUrl(u) {
    return typeof u === 'string' ? u.replace(/^background\/(bg\d+)\.png$/i, 'background/$1.webp') : u;
}

function getBgBinKey(bgObj) {
    if (!bgObj) return '';
    if (bgObj.isIdbCustom && bgObj.idbId) return `idb-bg:${bgObj.idbId}`;
    return bgObj.bg || '';
}

function getRestorableDeletedSongs() {
    return allMasterSongs.filter((s) => {
        const k = getSongKey(s);
        return deletedSongKeys.has(k) && !permanentlyDeletedSongKeys.has(k);
    });
}

function getRestorableDeletedBgKeys() {
    return [...deletedBgUrls].filter((k) => !permanentlyDeletedBgUrls.has(k) && Boolean(findBgByBinKey(k).bgObj));
}

function isStoredCustomItem(item) {
    if (!item) return false;
    if (item.isIdbCustom && item.idbId) return true;
    if (item.isDiskCustom && item.diskId && localDiskApiAvailable) return true;
    if (localDiskApiAvailable && !item.isWeDir && !item.isCustomAudioTrack && !item.isIdbCustom && !item.isDiskCustom) return true;
    return false;
}

function getBinItemBreakdown(mode) {
    const items = mode === 'songs'
        ? getRestorableDeletedSongs()
        : getRestorableDeletedBgKeys().map((k) => findBgByBinKey(k).bgObj);
    let storedCount = 0;
    let hiddenCount = 0;
    for (const item of items) {
        if (isStoredCustomItem(item)) storedCount++;
        else hiddenCount++;
    }
    return { total: items.length, storedCount, hiddenCount };
}

function syncEmptyBinButtonUI(mode) {
    if (!emptyBinBtn) return { total: 0, storedCount: 0, hiddenCount: 0 };
    const breakdown = getBinItemBreakdown(mode);
    const { total, storedCount, hiddenCount } = breakdown;
    emptyBinBtn.style.display = total > 0 ? 'inline-flex' : 'none';
    if (total === 0) return breakdown;
    const icon = emptyBinBtn.querySelector('i');
    const span = emptyBinBtn.querySelector('span');
    if (storedCount > 0 && hiddenCount > 0) {
        if (icon) icon.className = 'fas fa-trash-alt';
        if (span) span.textContent = t('clearBinMixedBtn', 'Delete / Hide All');
    } else if (storedCount === 0) {
        if (icon) icon.className = 'fas fa-eye-slash';
        if (span) span.textContent = t('hideAllPermBtn', 'Hide All Permanently');
    } else {
        if (icon) icon.className = 'fas fa-trash-alt';
        if (span) span.textContent = t('emptyBinBtn', 'Delete All Permanently');
    }
    return breakdown;
}

function renderRestoreModal() {
    if (!restoreModal || !restoreItemsList) return;
    restoreItemsList.innerHTML = '';

    if (currentRestoreMode === 'songs') {
        if (restoreModalTitle) restoreModalTitle.textContent = t('restoreSongsModalTitle', 'Restore Deleted Songs');
        const deletedMasters = getRestorableDeletedSongs();
        if (restoreAllBtn) {
            const span = restoreAllBtn.querySelector('span');
            if (span) span.textContent = t('restoreAllBtn', 'Restore All');
            restoreAllBtn.style.display = deletedMasters.length > 0 ? 'inline-flex' : 'none';
        }
        syncEmptyBinButtonUI('songs');
        if (restoreDoneBtn) restoreDoneBtn.textContent = t('doneBtn', 'Done');

        if (deletedMasters.length === 0) {
            restoreItemsList.innerHTML = `<div class="restore-empty-msg">${escapeHtml(t('noDeletedItems', 'No deleted items.'))}</div>`;
            return;
        }

        deletedMasters.forEach((song) => {
            const key = getSongKey(song);
            const title = getDisplayTitle(song);
            const artist = getDisplayArtist(song);
            const thumb = sanitizeDisplayImgUrl(song.coverImage || '');
            const isStored = isStoredCustomItem(song);
            const actionLabel = isStored
                ? t('permDeleteSingleTitle', 'Delete permanently')
                : t('hidePermSingleTitle', 'Hide permanently');
            const actionIcon = isStored ? 'fa-trash-alt' : 'fa-eye-slash';

            const row = document.createElement('div');
            row.className = 'restore-item-row';
            row.innerHTML = `
                ${thumb ? `<img src="${escapeHtml(thumb)}" class="restore-item-thumb" alt="${escapeHtml(title)}">` : ''}
                <div class="restore-item-meta">
                    <span class="restore-item-title">${escapeHtml(title)}</span>
                    ${artist ? `<span class="restore-item-sub">${escapeHtml(artist)}</span>` : ''}
                </div>
                <div class="restore-item-actions">
                    <button type="button" class="restore-single-btn" title="${escapeHtml(t('restoreSingleTitle', 'Restore this item'))}" aria-label="${escapeHtml(t('restoreSingleTitle', 'Restore this item'))}">
                        <i class="fas fa-undo" aria-hidden="true"></i>
                    </button>
                    <button type="button" class="restore-perm-delete-btn" title="${escapeHtml(actionLabel)}" aria-label="${escapeHtml(actionLabel)}">
                        <i class="fas ${actionIcon}" aria-hidden="true"></i>
                    </button>
                </div>
            `;
            const thumbEl = row.querySelector('.restore-item-thumb');
            if (thumbEl) thumbEl.addEventListener('error', () => { thumbEl.style.display = 'none'; });
            row.querySelector('.restore-single-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                restoreSongByKey(key);
            });
            row.querySelector('.restore-perm-delete-btn')?.addEventListener('click', async (e) => {
                e.stopPropagation();
                const confirmed = await showDeleteConfirm({
                    message: (isStored
                        ? t('confirmPermDeleteItem', 'Permanently delete "$1" from storage?')
                        : t('confirmHidePermItem', 'Hide "$1" permanently?')
                    ).replace('$1', () => title),
                    title,
                    sub: artist,
                    thumb,
                    isBg: false,
                    keepRestoreOpen: true,
                    variant: isStored ? 'perm-delete' : 'hide',
                    hint: isStored
                        ? t('confirmPermDeleteHint', 'Erases the uploaded copy from wallpaper storage permanently. This cannot be undone.')
                        : t('confirmHidePermHint', 'Original files on your PC or in the wallpaper package are never deleted. Use Reset Settings to show hidden items again.')
                });
                if (confirmed) permanentlyDeleteSongByKey(key);
            });
            restoreItemsList.appendChild(row);
        });
    } else {
        if (restoreModalTitle) restoreModalTitle.textContent = t('restoreBgsModalTitle', 'Restore Deleted Backgrounds');
        const deletedBgKeys = getRestorableDeletedBgKeys();
        if (restoreAllBtn) {
            const span = restoreAllBtn.querySelector('span');
            if (span) span.textContent = t('restoreAllBtn', 'Restore All');
            restoreAllBtn.style.display = deletedBgKeys.length > 0 ? 'inline-flex' : 'none';
        }
        syncEmptyBinButtonUI('bgs');
        if (restoreDoneBtn) restoreDoneBtn.textContent = t('doneBtn', 'Done');

        if (deletedBgKeys.length === 0) {
            restoreItemsList.innerHTML = `<div class="restore-empty-msg">${escapeHtml(t('noDeletedItems', 'No deleted items.'))}</div>`;
            return;
        }

        deletedBgKeys.forEach((binKey) => {
            const { canonicalIdx, bgObj } = findBgByBinKey(binKey);
            const thumb = sanitizeDisplayImgUrl(bgObj ? (bgObj.thumb || bgObj.bg) : binKey);
            const title = bgObj ? (bgObj.name || `${t('bgTitle', 'Background')} #${canonicalIdx}`) : `${t('bgTitle', 'Background')} #${canonicalIdx >= 0 ? canonicalIdx : '?'}`;
            const isStored = isStoredCustomItem(bgObj);
            const actionLabel = isStored
                ? t('permDeleteSingleTitle', 'Delete permanently')
                : t('hidePermSingleTitle', 'Hide permanently');
            const actionIcon = isStored ? 'fa-trash-alt' : 'fa-eye-slash';

            const row = document.createElement('div');
            row.className = 'restore-item-row';
            row.innerHTML = `
                ${thumb ? `<img src="${escapeHtml(thumb)}" class="restore-item-thumb is-bg" alt="${escapeHtml(title)}">` : ''}
                <div class="restore-item-meta">
                    <span class="restore-item-title">${escapeHtml(title)}</span>
                </div>
                <div class="restore-item-actions">
                    <button type="button" class="restore-single-btn" title="${escapeHtml(t('restoreSingleTitle', 'Restore this item'))}" aria-label="${escapeHtml(t('restoreSingleTitle', 'Restore this item'))}">
                        <i class="fas fa-undo" aria-hidden="true"></i>
                    </button>
                    <button type="button" class="restore-perm-delete-btn" title="${escapeHtml(actionLabel)}" aria-label="${escapeHtml(actionLabel)}">
                        <i class="fas ${actionIcon}" aria-hidden="true"></i>
                    </button>
                </div>
            `;
            const thumbEl = row.querySelector('.restore-item-thumb');
            if (thumbEl) thumbEl.addEventListener('error', () => { thumbEl.style.display = 'none'; });
            row.querySelector('.restore-single-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                restoreBgByUrl(binKey);
            });
            row.querySelector('.restore-perm-delete-btn')?.addEventListener('click', async (e) => {
                e.stopPropagation();
                const confirmed = await showDeleteConfirm({
                    message: (isStored
                        ? t('confirmPermDeleteItem', 'Permanently delete "$1" from storage?')
                        : t('confirmHidePermItem', 'Hide "$1" permanently?')
                    ).replace('$1', () => title),
                    title,
                    sub: '',
                    thumb,
                    isBg: true,
                    keepRestoreOpen: true,
                    variant: isStored ? 'perm-delete' : 'hide',
                    hint: isStored
                        ? t('confirmPermDeleteHint', 'Erases the uploaded copy from wallpaper storage permanently. This cannot be undone.')
                        : t('confirmHidePermHint', 'Original files on your PC or in the wallpaper package are never deleted. Use Reset Settings to show hidden items again.')
                });
                if (confirmed) permanentlyDeleteBgByUrl(binKey);
            });
            restoreItemsList.appendChild(row);
        });
    }
}

async function purgeIdbSongResources(song) {
    if (!song || !song.isIdbCustom || !song.idbId) return false;
    let ok = false;
    try {
        ok = Boolean(await idbDelete('custom_songs', song.idbId));
    } catch {
        ok = false;
    }
    if (!ok) return false;
    const urls = idbSongObjectUrls.get(song.idbId) || [];
    urls.forEach((u) => { try { URL.revokeObjectURL(u); } catch {} });
    idbSongObjectUrls.delete(song.idbId);
    if (song.genericSubtitle) {
        inlineSrtRegistry.delete(song.genericSubtitle);
        subtitleCache.delete(song.genericSubtitle);
    }
    if (song.subtitle && typeof song.subtitle === 'object') {
        Object.values(song.subtitle).forEach((k) => {
            if (typeof k === 'string' && k.startsWith('idb-srt:')) {
                inlineSrtRegistry.delete(k);
                subtitleCache.delete(k);
            }
        });
    }
    if (song.rawMusicFile) delete karaokeMap[song.rawMusicFile];
    idbCustomSongs = idbCustomSongs.filter((s) => s.idbId !== song.idbId);
    allMasterSongs = [...builtinMasterSongs, ...diskCustomSongs, ...weDirMvSongs, ...idbCustomSongs];
    return true;
}

async function purgeDiskSongResources(song) {
    if (!song || !song.isDiskCustom || !song.diskId) return false;
    const songKey = getSongKey(song);
    if (!localDiskApiAvailable) {
        if (songKey) permanentlyDeletedSongKeys.add(songKey);
        return true;
    }
    try {
        const res = await fetch(`/api/custom/song?id=${encodeURIComponent(song.diskId)}`, {
            method: 'DELETE',
            headers: apiFetchHeaders()
        });
        if (!res.ok) return false;
    } catch {
        return false;
    }
    if (song.rawMusicFile) delete karaokeMap[song.rawMusicFile];
    if (song.subtitle && typeof song.subtitle === 'object') {
        Object.values(song.subtitle).forEach((k) => {
            if (typeof k === 'string' && k) subtitleCache.delete(k);
        });
    }
    diskCustomSongs = diskCustomSongs.filter((s) => s.diskId !== song.diskId);
    allMasterSongs = [...builtinMasterSongs, ...diskCustomSongs, ...weDirMvSongs, ...idbCustomSongs];
    return true;
}

async function clearSongDefaultBgKeyReferences(removedBgKey) {
    if (!removedBgKey) return;
    const normRemoved = normalizeLegacyBgUrl(removedBgKey).toLowerCase();
    for (const s of [...builtinMasterSongs, ...diskCustomSongs, ...idbCustomSongs, ...playlist]) {
        if (s && typeof s.defaultBgKey === 'string' && normalizeLegacyBgUrl(s.defaultBgKey).toLowerCase() === normRemoved) {
            s.defaultBgKey = '';
        }
    }
    if (!isHttpOrigin()) {
        try {
            const rawIdbSongs = await idbGetAll('custom_songs').catch(() => []);
            for (const rec of (rawIdbSongs || [])) {
                if (rec && typeof rec.defaultBgKey === 'string' && normalizeLegacyBgUrl(rec.defaultBgKey).toLowerCase() === normRemoved) {
                    await idbPut('custom_songs', { ...rec, defaultBgKey: '' });
                }
            }
        } catch {}
    }
}

async function purgeDiskBgResources(bgObj, { skipRebuild = false } = {}) {
    if (!bgObj || !bgObj.isDiskCustom || !bgObj.diskId) return false;
    const binKey = getBgBinKey(bgObj);
    if (!localDiskApiAvailable) {
        if (binKey) permanentlyDeletedBgUrls.add(binKey);
        return true;
    }
    try {
        const res = await fetch(`/api/custom/bg?id=${encodeURIComponent(bgObj.diskId)}`, {
            method: 'DELETE',
            headers: apiFetchHeaders()
        });
        if (!res.ok) return false;
    } catch {
        return false;
    }
    diskCustomBgs = diskCustomBgs.filter((b) => b.diskId !== bgObj.diskId);
    if (binKey) await clearSongDefaultBgKeyReferences(binKey);
    if (!skipRebuild) rebuildAvailableBackgrounds();
    return true;
}

async function purgeIdbBgResources(bgObj, { skipRebuild = false } = {}) {
    if (!bgObj || !bgObj.isIdbCustom || !bgObj.idbId) return false;
    const binKey = getBgBinKey(bgObj);
    let ok = false;
    try {
        ok = Boolean(await idbDelete('custom_bgs', bgObj.idbId));
    } catch {
        ok = false;
    }
    if (!ok) return false;
    const objUrl = idbBgObjectUrls.get(bgObj.idbId);
    if (objUrl) {
        try { URL.revokeObjectURL(objUrl); } catch {}
        idbBgObjectUrls.delete(bgObj.idbId);
    }
    idbCustomBgs = idbCustomBgs.filter((b) => b.idbId !== bgObj.idbId);
    if (binKey) await clearSongDefaultBgKeyReferences(binKey);
    if (!skipRebuild) rebuildAvailableBackgrounds();
    return true;
}

async function purgeBuiltinSongResources(song) {
    if (!song || !song.musicFile || !localDiskApiAvailable) return false;
    try {
        const res = await fetch(`/api/builtin/song?key=${encodeURIComponent(song.musicFile)}`, {
            method: 'DELETE',
            headers: apiFetchHeaders()
        });
        if (!res.ok) return false;
    } catch {
        return false;
    }
    if (song.rawMusicFile) delete karaokeMap[song.rawMusicFile];
    if (song.subtitle && typeof song.subtitle === 'object') {
        Object.values(song.subtitle).forEach((k) => {
            if (typeof k === 'string' && k) subtitleCache.delete(k);
        });
    }
    const targetKey = getSongKey(song);
    builtinMasterSongs = builtinMasterSongs.filter((s) => getSongKey(s) !== targetKey);
    allMasterSongs = [...builtinMasterSongs, ...diskCustomSongs, ...weDirMvSongs, ...idbCustomSongs];
    return true;
}

async function purgeBuiltinBgResources(bgObj, { skipRebuild = false } = {}) {
    if (!bgObj || !bgObj.bg || !localDiskApiAvailable) return false;
    try {
        const res = await fetch(`/api/builtin/bg?bg=${encodeURIComponent(bgObj.bg)}`, {
            method: 'DELETE',
            headers: apiFetchHeaders()
        });
        if (!res.ok) return false;
    } catch {
        return false;
    }
    const target = getBgBinKey(bgObj);
    const deletedIdx = builtinBackgrounds.findIndex((b) => getBgBinKey(b) === target) + 1;
    builtinBackgrounds = builtinBackgrounds.filter((b) => getBgBinKey(b) !== target);
    if (deletedIdx >= 1) {
        const fallbackDefBg = builtinBackgrounds.length > 0 ? 1 : 0;
        for (const s of new Set([...builtinMasterSongs, ...allMasterSongs, ...playlist])) {
            if (!s || typeof s.default_bg !== 'number') continue;
            if (s.default_bg === deletedIdx) s.default_bg = fallbackDefBg;
            else if (s.default_bg > deletedIdx) s.default_bg -= 1;
        }
    }
    if (target) await clearSongDefaultBgKeyReferences(target);
    if (!skipRebuild) {
        rebuildAvailableBackgrounds();
        if (typeof applyBackground === 'function') applyBackground();
    }
    return true;
}

async function permanentlyDeleteSongByKey(key, { skipUi = false } = {}) {
    if (!deletedSongKeys.has(key)) return false;
    const master = allMasterSongs.find((m) => getSongKey(m) === key);
    let ok = true;
    if (master && master.isIdbCustom && master.idbId) {
        ok = await purgeIdbSongResources(master);
    } else if (master && master.isDiskCustom && master.diskId) {
        ok = await purgeDiskSongResources(master);
    } else if (master && localDiskApiAvailable && !master.isWeDir && !master.isCustomAudioTrack) {
        ok = await purgeBuiltinSongResources(master);
    } else if (master) {
        permanentlyDeletedSongKeys.add(key);
    }
    if (!ok) {
        if (!skipUi && typeof showUploadToast === 'function') {
            showUploadToast(t('errDeleteFailed', 'Failed to delete item. Please try again.'));
        }
        return false;
    }
    deletedSongKeys.delete(key);
    for (const pl of userPlaylists) {
        if (Array.isArray(pl.order)) pl.order = pl.order.filter((k) => k !== key);
        if (pl.prefs && typeof pl.prefs === 'object') delete pl.prefs[key];
        if (pl.currentSongKey === key) pl.currentSongKey = null;
    }
    if (!skipUi) {
        updateRestoreButtonsUI();
        saveUserPlaylists();
        saveState();
        renderRestoreModal();
        if (getRestorableDeletedSongs().length === 0) closeRestoreModal();
    }
    return true;
}

async function permanentlyDeleteBgByUrl(binKey, { skipUi = false, skipRebuild = false } = {}) {
    if (!deletedBgUrls.has(binKey)) return false;
    const { bgObj } = findBgByBinKey(binKey);
    let ok = true;
    if (bgObj && bgObj.isIdbCustom && bgObj.idbId) {
        ok = await purgeIdbBgResources(bgObj, { skipRebuild });
    } else if (bgObj && bgObj.isDiskCustom && bgObj.diskId) {
        ok = await purgeDiskBgResources(bgObj, { skipRebuild });
    } else if (bgObj && localDiskApiAvailable && !bgObj.isWeDir) {
        ok = await purgeBuiltinBgResources(bgObj, { skipRebuild });
    } else if (bgObj) {
        permanentlyDeletedBgUrls.add(binKey);
    }
    if (!ok) {
        if (!skipUi && typeof showUploadToast === 'function') {
            showUploadToast(t('errDeleteFailed', 'Failed to delete item. Please try again.'));
        }
        return false;
    }
    deletedBgUrls.delete(binKey);
    if (!skipUi) {
        updateRestoreButtonsUI();
        saveState();
        renderRestoreModal();
        if (getRestorableDeletedBgKeys().length === 0) closeRestoreModal();
    }
    return true;
}

let isEmptyingRestoreBin = false;
async function emptyCurrentRestoreBin() {
    if (isEmptyingRestoreBin) return;
    isEmptyingRestoreBin = true;
    let hadFailure = false;
    try {
        if (currentRestoreMode === 'songs') {
            for (const k of [...deletedSongKeys]) {
                const ok = await permanentlyDeleteSongByKey(k, { skipUi: true });
                if (!ok) hadFailure = true;
            }
            updateRestoreButtonsUI();
            saveUserPlaylists();
            saveState();
            if (deletedSongKeys.size === 0) closeRestoreModal();
            else renderRestoreModal();
        } else {
            for (const u of [...deletedBgUrls]) {
                const ok = await permanentlyDeleteBgByUrl(u, { skipUi: true, skipRebuild: true });
                if (!ok) hadFailure = true;
            }
            rebuildAvailableBackgrounds();
            updateRestoreButtonsUI();
            saveState();
            if (deletedBgUrls.size === 0) closeRestoreModal();
            else renderRestoreModal();
        }
        if (hadFailure) {
            showUploadToast(t('errDeleteFailed', 'Failed to delete item. Please try again.'));
        }
    } finally {
        isEmptyingRestoreBin = false;
    }
}

function restoreSongByKey(key) {
    if (!deletedSongKeys.has(key)) return;
    deletedSongKeys.delete(key);
    const master = allMasterSongs.find((m) => getSongKey(m) === key);
    if (master) {
        const existingKeys = new Set(playlist.map((s) => getSongKey(s)));
        if (!existingKeys.has(key)) {
            const activePl = getActivePlaylistObj();
            const prefs = (activePl && activePl.prefs) ? activePl.prefs : {};
            const restored = { ...master };
            restored.selected = Object.prototype.hasOwnProperty.call(prefs, key)
                ? Boolean(prefs[key])
                : ((!activePl || activePl.isDefault) ? (restored.default !== false) : false);
            playlist.push(restored);
            if (!basePlaylistOrder.includes(key)) basePlaylistOrder.push(key);
        }
    }
    renderPlaylist();
    updateRestoreButtonsUI();
    updateLangButtonVisibility();
    saveUserPlaylists();
    saveState();
    extractAudioDurations().then((updated) => {
        if (updated && typeof renderPlaylist === 'function') renderPlaylist();
    }).catch(() => {});
    renderRestoreModal();
    if (getRestorableDeletedSongs().length === 0) {
        closeRestoreModal();
    }
}

function restoreBgByUrl(bgUrl) {
    if (!deletedBgUrls.has(bgUrl)) return;
    deletedBgUrls.delete(bgUrl);
    normalizeBgOrder();
    renderBgGrid();
    applyBackground();
    refreshBgSlideshow(true);
    updateRestoreButtonsUI();
    saveState();
    renderRestoreModal();
    if (getRestorableDeletedBgKeys().length === 0) {
        closeRestoreModal();
    }
}

if (restoreModal) restoreModal.addEventListener('click', (e) => { e.stopPropagation(); });
if (closeRestoreModalBtn) closeRestoreModalBtn.addEventListener('click', (e) => { e.stopPropagation(); closeRestoreModal(); });
if (restoreDoneBtn) restoreDoneBtn.addEventListener('click', (e) => { e.stopPropagation(); closeRestoreModal(); });
if (restoreAllBtn) {
    restoreAllBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const count = currentRestoreMode === 'songs'
            ? getRestorableDeletedSongs().length
            : getRestorableDeletedBgKeys().length;
        if (count === 0) return;
        const msg = (currentRestoreMode === 'songs'
            ? t('confirmRestoreAllSongs', 'Restore all $1 songs from the bin?')
            : t('confirmRestoreAllBgs', 'Restore all $1 backgrounds from the bin?')
        ).replace('$1', () => String(count));
        const confirmed = await showDeleteConfirm({
            variant: 'restore',
            message: msg,
            isBg: currentRestoreMode !== 'songs',
            keepRestoreOpen: true,
            hint: t('confirmRestoreAllHint', 'All deleted items will return to your active list.')
        });
        if (!confirmed) return;
        if (currentRestoreMode === 'songs') {
            restoreDeletedSongs();
        } else {
            restoreDeletedBgs();
        }
        closeRestoreModal();
    });
}
if (emptyBinBtn) {
    emptyBinBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const isSongs = currentRestoreMode === 'songs';
        const { total, storedCount, hiddenCount } = getBinItemBreakdown(currentRestoreMode);
        if (total === 0) return;
        let msg;
        let hint;
        let variant;
        if (storedCount > 0 && hiddenCount > 0) {
            msg = (isSongs
                ? t('confirmEmptyBinMixedSongs', 'Permanently delete $1 uploaded song(s) and hide $2 bundled/folder song(s)?')
                : t('confirmEmptyBinMixedBgs', 'Permanently delete $1 uploaded background(s) and hide $2 bundled/folder background(s)?')
            ).replace('$1', () => String(storedCount)).replace('$2', () => String(hiddenCount));
            hint = t('confirmEmptyBinMixedHint', 'Uploaded copies will be erased permanently. Bundled and PC folder files are never deleted and can be shown again via Reset Settings.');
            variant = 'mixed-bin';
        } else if (storedCount === 0) {
            msg = (isSongs
                ? t('confirmHideAllSongs', 'Hide all $1 songs permanently?')
                : t('confirmHideAllBgs', 'Hide all $1 backgrounds permanently?')
            ).replace('$1', () => String(hiddenCount));
            hint = t('confirmHidePermHint', 'Original files on your PC or in the wallpaper package are never deleted. Use Reset Settings to show hidden items again.');
            variant = 'hide';
        } else {
            msg = (isSongs
                ? t('confirmEmptyBinSongs', 'Permanently delete all $1 uploaded songs?')
                : t('confirmEmptyBinBgs', 'Permanently delete all $1 uploaded backgrounds?')
            ).replace('$1', () => String(storedCount));
            hint = t('confirmPermDeleteHint', 'Erases the uploaded copy from wallpaper storage permanently. This cannot be undone.');
            variant = 'perm-delete';
        }
        const confirmed = await showDeleteConfirm({
            message: msg,
            isBg: !isSongs,
            keepRestoreOpen: true,
            variant,
            hint
        });
        if (confirmed) emptyCurrentRestoreBin();
    });
}
document.addEventListener('click', (e) => {
    if (
        restoreModal?.classList.contains('show') &&
        !confirmDeleteModal?.classList.contains('show') &&
        e !== _dismissedConfirmOnEvent &&
        !restoreModal.contains(e.target) &&
        !confirmDeleteModal?.contains(e.target) &&
        !plRestoreSongsBtn?.contains(e.target) &&
        !bgRestoreBtn?.contains(e.target)
    ) {
        e.preventDefault();
        e.stopPropagation();
        _dismissedRestoreOnEvent = e;
        closeRestoreModal();
    }
}, true);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && restoreModal?.classList.contains('show') && !confirmDeleteModal?.classList.contains('show')) {
        e.preventDefault();
        closeRestoreModal();
    }
});

function getPresetDisplayName(preset) {
    if (!preset || typeof preset.name !== 'string') return '';
    if (preset.builtin && BUILTIN_PRESET_I18N_KEYS[preset.name]) {
        return t(BUILTIN_PRESET_I18N_KEYS[preset.name], preset.name);
    }
    return preset.name;
}

function getPlaylistDisplayName(pl) {
    if (!pl || typeof pl.name !== 'string') return t('defaultPlaylistName', 'Playlist');
    if (pl.isDefault && (pl.name === 'Playlist' || pl.name === 'All Songs')) {
        return t('defaultPlaylistName', 'Playlist');
    }
    return pl.name;
}

function refreshAllOskLayouts() {
    for (const fn of oskRefreshers) {
        try { fn(); } catch {}
    }
}

function applyUiLanguage(lang) {
    uiLanguage = UI_LANGS.includes(lang) ? lang : 'en';
    document.documentElement.lang = uiLanguage;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.dataset.i18n;
        if (key) el.textContent = t(key, el.textContent);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
        const key = el.dataset.i18nTitle;
        if (key) el.title = t(key, el.title);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
        const key = el.dataset.i18nPlaceholder;
        if (key) el.placeholder = t(key, el.placeholder);
    });
    if (typeof updateShuffleBtnUI === 'function') updateShuffleBtnUI();
    if (typeof updateRepeatBtnUI === 'function') updateRepeatBtnUI();
    if (typeof renderPlaylistDropdown === 'function') renderPlaylistDropdown();
    if (typeof populatePresetSelect === 'function') populatePresetSelect();
    if (typeof updatePresetActionButtons === 'function') updatePresetActionButtons();
    if (typeof updateRestoreButtonsUI === 'function') updateRestoreButtonsUI();
    if (typeof updateAddSongFormUI === 'function') updateAddSongFormUI();
    if (restoreModal?.classList.contains('show')) renderRestoreModal();
    if (creditModal?.classList.contains('show') && typeof updateCreditScrollbar === 'function') {
        requestAnimationFrame(updateCreditScrollbar);
    }
    if (typeof updateJSTClock === 'function') updateJSTClock();
    refreshAllOskLayouts();
    if (resetSettingsBtn) {
        resetSettingsBtn.innerText = t('resetSettingsBtn', 'Reset');
    }
    updateLangButtonVisibility();
    if (typeof renderPlaylist === 'function') renderPlaylist();
    if (Array.isArray(playlist) && playlist[currentIndex]) {
        applyMarquee(trackTitle, getDisplayTitle(playlist[currentIndex]));
        applyMarquee(trackArtist, getDisplayArtist(playlist[currentIndex]));
    }
}

function getSongAvailableSubLangs(song) {
    if (!song) return [];
    const subMap = (song.subtitle && typeof song.subtitle === 'object') ? song.subtitle : null;
    const explicitLangs = subMap ? SUB_LANGS.filter((l) => Boolean(subMap[l])) : [];
    if (explicitLangs.length > 0) return explicitLangs;
    if (song.genericSubtitle) return [uiLanguage];
    return [];
}

/* Dynamic language selector: adapts to current song's available subtitles */
function updateLangButtonVisibility({ skipReload = false } = {}) {
    const visibleLangs = uiLanguage === 'ja'
        ? ['ja', 'romaji']
        : ['ja', 'romaji', uiLanguage];

    const activeSong = (Array.isArray(playlist) && playlist[currentIndex]) ? playlist[currentIndex] : null;
    const songAvailLangs = activeSong ? getSongAvailableSubLangs(activeSong) : visibleLangs;
    const subToolbar = document.getElementById('sub-toolbar');
    const isSingleOrNoSub = Boolean(activeSong) && songAvailLangs.length <= 1;

    if (subToolbar) {
        subToolbar.style.display = isSingleOrNoSub ? 'none' : '';
    }

    document.querySelectorAll('.sub-controls-left [data-lang], .sub-controls-right [data-lang]').forEach((btn) => {
        btn.style.display = (!isSingleOrNoSub && songAvailLangs.includes(btn.dataset.lang)) ? '' : 'none';
    });

    const nextLeft = activeSong && songAvailLangs.length === 1
        ? songAvailLangs[0]
        : activeSong && songAvailLangs.length === 0
            ? null
            : (preferredLeftSubLang
                ? (songAvailLangs.includes(preferredLeftSubLang) ? preferredLeftSubLang : (songAvailLangs[0] || null))
                : null);
    let nextRight = activeSong && songAvailLangs.length <= 1
        ? null
        : (preferredRightSubLang
            ? (songAvailLangs.includes(preferredRightSubLang) ? preferredRightSubLang : (songAvailLangs.find((l) => l !== nextLeft) || null))
            : null);
    if (nextLeft && nextRight === nextLeft) {
        nextRight = songAvailLangs.find((l) => l !== nextLeft) || null;
    }
    const subChanged = (nextLeft !== leftSubLang || nextRight !== rightSubLang);
    leftSubLang = nextLeft;
    rightSubLang = nextRight;
    if (typeof applySubtitleUI === 'function') applySubtitleUI();
    if (!skipReload && subChanged && typeof updateSubtitlesData === 'function') updateSubtitlesData();
}

const DAYS_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CLOCK_DATE_FORMATS = ['ymd_dot', 'dmy_slash', 'mdy_slash', 'd_mmm_y', 'ymd_dash', 'dmy_dot'];
const CLOCK_DATE_LABELS = {
    ymd_dot: 'YYYY.MM.DD',
    dmy_slash: 'DD/MM/YYYY',
    mdy_slash: 'MM/DD/YYYY',
    d_mmm_y: 'DD MMM YYYY',
    ymd_dash: 'YYYY-MM-DD',
    dmy_dot: 'DD.MM.YYYY'
};
const CLOCK_WEEKDAY_MODES = ['short', 'full', 'off'];
const BG_SLIDESHOW_TRANSITIONS = [
    { id: 'crossfade', label: 'Crossfade' },
    { id: 'ken_burns', label: 'Ken Burns' },
    { id: 'wipe', label: 'Feathered Wipe' },
    { id: 'slide', label: 'Slide + Fade' },
    { id: 'dip', label: 'Dreamy Dip' }
];

const DEFAULT_SETTINGS = Object.freeze({
    performanceMode: 'power',
    repeatMode: 1,
    visEnabled: true,
    bgMode: 'song_mv_small',
    currentImageIndex: 1,
    userChosenBgIndex: 1,
    bgOrderUrls: null,
    useSongDefaultBgInSmallMv: true,
    volume: 0.5,
    isMuted: false,
    layoutYOffset: 0,
    layoutXOffset: 0,
    layoutBaselineV2: true,
    layoutBaselineV3: true,
    globalYOffset: 0,
    globalXOffset: 0,
    smallMvSizeMult: 1,
    smallMvYOffset: 0,
    smallMvXOffset: 0,
    bgSizeValue: 100,
    bgXOffset: 50,
    bgYOffset: 50,
    isCenterY: false,
    isMirrored: false,
    isSubtitleVisible: true,
    isShowFurigana: true,
    isKaraokeWipe: true,
    isSingerColors: true,
    isBgSlideshow: false,
    bgSlideshowSec: 15,
    bgSlideshowTransition: 'crossfade',
    clockFormat24: true,    clockShowSeconds: true,
    clockShowTime: true,
    useJST: false,
    clockTimeTop: true,
    clockDateFormat: 'dmy_slash',
    clockWeekdayMode: 'short',
    isClockLocked: false,
    clockSoloX: 0,
    clockSoloY: 0,
    leftSubLang: 'ja',
    rightSubLang: 'romaji',
    subLayout: 'stacked',
    subLayoutMode: 'stacked',
    isShuffle: false,
    isPlayerFolded: false,
    bgBrightness: 50,
    bgSaturation: 60,
    bgContrast: 52,
    bgBlur: 0,
    isBgMouseAnim: true
});

const FALLBACK_BUILTIN_PRESETS = [
    {
        name: 'Power (Recommended)',
        builtin: true,
        state: {
            performanceMode: 'power',
            bgMode: 'song_mv_small',
            isBgMouseAnim: true,
            visEnabled: true,
            isPlayerFolded: false,
            isSubtitleVisible: true,
            isKaraokeWipe: true,
            isSingerColors: true,
            leftSubLang: 'ja',
            rightSubLang: 'romaji',
            subLayout: 'stacked',
            subLayoutMode: 'stacked'
        }
    },
    {
        name: 'Efficient (Ultra Low Power)',
        builtin: true,
        state: {
            performanceMode: 'efficient',
            bgMode: 'image',
            isBgSlideshow: false,
            isBgMouseAnim: false,
            visEnabled: false,
            isPlayerFolded: false,
            isSubtitleVisible: true,
            isKaraokeWipe: false,
            isSingerColors: false,
            leftSubLang: 'ja',
            rightSubLang: 'romaji',
            subLayout: 'stacked',
            subLayoutMode: 'stacked'
        }
    },
    {
        name: 'MV Cinema',
        builtin: true,
        state: {
            performanceMode: 'power',
            bgMode: 'song_mv_full',
            isBgMouseAnim: true,
            visEnabled: false,
            isPlayerFolded: true,
            isSubtitleVisible: false,
            closeSettingsOnLoad: true,
            isKaraokeWipe: true,
            isSingerColors: true,
            leftSubLang: 'ja',
            rightSubLang: 'romaji',
            subLayout: 'stacked',
            subLayoutMode: 'stacked'
        }
    }
];

/* ==========================================================================
   Application State
   ========================================================================== */
let allMasterSongs = [];
let rawBuiltinMasterSongs = [];
let builtinMasterSongs = [];
let localDiskApiAvailable = false;
let diskCustomSongs = [];
let weDirMvSongs = [];
let idbCustomSongs = [];
const weDirMvPaths = new Set();
let playlist = [];
let builtinBackgrounds = [];
let diskCustomBgs = [];
let weDirBgs = [];
let idbCustomBgs = [];
const weDirBgPaths = new Set();
const inlineSrtRegistry = new Map();
const idbSongObjectUrls = new Map();
const idbBgObjectUrls = new Map();

function normBuiltinKey(p) {
    return String(p || '').trim().replace(/\\/g, '/').toLowerCase();
}
let basePlaylistOrder = [];
let deletedSongKeys = new Set();
let deletedBgUrls = new Set();
let permanentlyDeletedSongKeys = new Set();
let permanentlyDeletedBgUrls = new Set();
let userPlaylists = [];
let activePlaylistId = 'default';
let renamingPlaylistId = null;
let currentIndex = 0;
let isPlaying = false;
let pendingResume = null;
let savedPresetName = null;
let lastResumeSaveTs = 0;
let isShuffle = DEFAULT_SETTINGS.isShuffle;
let repeatMode = DEFAULT_SETTINGS.repeatMode;
let activeLayer = 1;
let isDragging = false;
let isVolumeDragging = false;
let bgMode = DEFAULT_SETTINGS.bgMode;
let currentMvSrc = '';
let failedMvSrc = '';
let mvLoadTimer = null;
let mvLoadSeq = 0;
let mvLoadAbort = null;
let bgLoadSeq = 0;
let bgUnderlayTimer = null;
let cleanupBgUnderlayListener = null;
if (!earlyVolumeBuffered) {
    currentVolume = DEFAULT_SETTINGS.volume;
    isMuted = DEFAULT_SETTINGS.isMuted;
}

const DURABLE_DB_NAME = 'wp_player_durable_db';
const DURABLE_KV_STORE = 'kv';
let durableDbPromise = null;

function isHttpOrigin() {
    const proto = typeof window !== 'undefined' && window.location ? window.location.protocol : '';
    return proto === 'http:' || proto === 'https:';
}

function openDurableDb() {
    if (typeof indexedDB === 'undefined' || isHttpOrigin()) return Promise.resolve(null);
    if (durableDbPromise) return durableDbPromise;
    let syncFailed = false;
    const p = new Promise((resolve) => {
        let settled = false;
        const failAndReset = () => {
            if (settled) return;
            settled = true;
            syncFailed = true;
            clearTimeout(timer);
            durableDbPromise = null;
            resolve(null);
        };
        const timer = setTimeout(failAndReset, 3000);
        try {
            const req = indexedDB.open(DURABLE_DB_NAME, 2);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(DURABLE_KV_STORE)) {
                    db.createObjectStore(DURABLE_KV_STORE);
                }
                if (!db.objectStoreNames.contains('custom_songs')) {
                    db.createObjectStore('custom_songs', { keyPath: 'id' });
                }
                if (!db.objectStoreNames.contains('custom_bgs')) {
                    db.createObjectStore('custom_bgs', { keyPath: 'id' });
                }
            };
            req.onblocked = failAndReset;
            req.onsuccess = (e) => {
                const db = e.target.result;
                if (settled) {
                    try { db.close(); } catch {}
                    return;
                }
                settled = true;
                clearTimeout(timer);
                db.onclose = () => { durableDbPromise = null; };
                db.onversionchange = () => {
                    try { db.close(); } catch {}
                    durableDbPromise = null;
                };
                resolve(db);
            };
            req.onerror = failAndReset;
        } catch {
            failAndReset();
        }
    });
    if (!syncFailed) durableDbPromise = p;
    return p;
}

async function durableStoreGet(key) {
    const db = await openDurableDb();
    if (!db) return null;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(DURABLE_KV_STORE, 'readonly');
            const req = tx.objectStore(DURABLE_KV_STORE).get(key);
            req.onsuccess = () => resolve(req.result === undefined ? null : req.result);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

function durableStoreSet(key, value) {
    openDurableDb().then((db) => {
        if (!db) return;
        try {
            let tx;
            try {
                tx = db.transaction(DURABLE_KV_STORE, 'readwrite', { durability: 'strict' });
            } catch {
                tx = db.transaction(DURABLE_KV_STORE, 'readwrite');
            }
            tx.objectStore(DURABLE_KV_STORE).put(value, key);
        } catch {}
    }).catch(() => {});
}

function durableStoreDelete(key) {
    return openDurableDb().then((db) => {
        if (!db) return false;
        return new Promise((resolve) => {
            let settled = false;
            const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
            try {
                const tx = db.transaction(DURABLE_KV_STORE, 'readwrite');
                tx.oncomplete = () => done(true);
                tx.onerror = () => done(false);
                tx.onabort = () => done(false);
                const req = tx.objectStore(DURABLE_KV_STORE).delete(key);
                req.onerror = () => done(false);
            } catch {
                done(false);
            }
        });
    }).catch(() => false);
}

function durableStoreClear() {
    openDurableDb().then((db) => {
        if (!db) return;
        try {
            const tx = db.transaction(DURABLE_KV_STORE, 'readwrite');
            tx.objectStore(DURABLE_KV_STORE).clear();
        } catch {}
    }).catch(() => {});
}

let lastIdbErrorName = '';

async function idbGet(storeName, key) {
    const db = await openDurableDb();
    if (!db || !db.objectStoreNames.contains(storeName)) return null;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).get(key);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

async function idbGetAll(storeName) {
    const db = await openDurableDb();
    if (!db || !db.objectStoreNames.contains(storeName)) return [];
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).getAll();
            req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => resolve([]);
        } catch {
            resolve([]);
        }
    });
}

async function idbPut(storeName, value) {
    lastIdbErrorName = '';
    const db = await openDurableDb();
    if (!db || !db.objectStoreNames.contains(storeName)) return false;
    return new Promise((resolve) => {
        let settled = false;
        const done = (ok, errName = '') => {
            if (!settled) {
                settled = true;
                if (!ok && errName) lastIdbErrorName = errName;
                resolve(ok);
            }
        };
        try {
            const tx = db.transaction(storeName, 'readwrite');
            const req = tx.objectStore(storeName).put(value);
            tx.oncomplete = () => done(true);
            tx.onerror = () => done(false, tx.error?.name || req.error?.name || '');
            tx.onabort = () => done(false, tx.error?.name || req.error?.name || '');
            req.onerror = () => done(false, req.error?.name || tx.error?.name || '');
        } catch (err) {
            done(false, err?.name || '');
        }
    });
}

async function idbDelete(storeName, key) {
    const db = await openDurableDb();
    if (!db || !db.objectStoreNames.contains(storeName)) return false;
    return new Promise((resolve) => {
        let settled = false;
        const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
        try {
            const tx = db.transaction(storeName, 'readwrite');
            tx.oncomplete = () => done(true);
            tx.onerror = () => done(false);
            tx.onabort = () => done(false);
            const req = tx.objectStore(storeName).delete(key);
            req.onerror = () => done(false);
        } catch {
            done(false);
        }
    });
}

async function idbClear(storeName) {
    const db = await openDurableDb();
    if (!db || !db.objectStoreNames.contains(storeName)) return false;
    return new Promise((resolve) => {
        let settled = false;
        const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
        try {
            const tx = db.transaction(storeName, 'readwrite');
            tx.oncomplete = () => done(true);
            tx.onerror = () => done(false);
            tx.onabort = () => done(false);
            const req = tx.objectStore(storeName).clear();
            req.onerror = () => done(false);
        } catch {
            done(false);
        }
    });
}

async function hydrateFromDurableStore() {
    try {
        const [idbPlaylists, idbPresets, idbState] = await Promise.all([
            durableStoreGet('playlists'),
            durableStoreGet('presets'),
            durableStoreGet('state')
        ]);

        if (idbPresets && Array.isArray(idbPresets.presets)) {
            let localPresetsValid = false;
            let localPresetsTs = 0;
            try {
                const raw = localStorage.getItem(STORAGE_PRESETS_KEY);
                if (raw !== null) {
                    const parsedP = JSON.parse(raw);
                    if (Array.isArray(parsedP)) {
                        localPresetsValid = true;
                    } else if (parsedP && Array.isArray(parsedP.presets)) {
                        localPresetsValid = true;
                        localPresetsTs = Number(parsedP.updatedAt) || 0;
                    }
                }
            } catch {}
            const idbPresetsTs = Number(idbPresets.updatedAt) || 0;
            if (!localPresetsValid || (idbPresetsTs > localPresetsTs && idbPresets.presets.length > 0)) {
                try {
                    localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify({ updatedAt: idbPresetsTs, presets: idbPresets.presets }));
                } catch {}
            }
        }

        if (idbPlaylists && Array.isArray(idbPlaylists.playlists) && idbPlaylists.playlists.length > 0) {
            let localPlaylistsDoc = null;
            try {
                const rawPl = localStorage.getItem(STORAGE_PLAYLISTS_KEY);
                if (rawPl) localPlaylistsDoc = JSON.parse(rawPl);
            } catch {}
            const localCount = (localPlaylistsDoc && Array.isArray(localPlaylistsDoc.playlists)) ? localPlaylistsDoc.playlists.length : 0;
            const localUpdated = (localPlaylistsDoc && typeof localPlaylistsDoc.updatedAt === 'number') ? localPlaylistsDoc.updatedAt : 0;
            const idbUpdated = typeof idbPlaylists.updatedAt === 'number' ? idbPlaylists.updatedAt : 0;
            if (localCount === 0 || idbUpdated > localUpdated) {
                try {
                    localStorage.setItem(STORAGE_PLAYLISTS_KEY, JSON.stringify(idbPlaylists));
                } catch {}
            }
        }

        if (idbState && typeof idbState === 'object' && !Array.isArray(idbState)) {
            let hasValidLocalState = false;
            try {
                const rawState = localStorage.getItem(STORAGE_STATE_KEY);
                if (rawState) {
                    const parsedState = JSON.parse(rawState);
                    hasValidLocalState = Boolean(parsedState && typeof parsedState === 'object' && !Array.isArray(parsedState));
                }
            } catch {}
            if (!hasValidLocalState) {
                try {
                    localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(idbState));
                } catch {}
            }
        }
    } catch {}
}
let currentImageIndex = DEFAULT_SETTINGS.currentImageIndex;
let userChosenBgIndex = DEFAULT_SETTINGS.userChosenBgIndex;
let maxImageCount = 0;
let availableBackgrounds = [{ bg: '', thumb: '' }];
let bgOrder = [];

let performanceMode = DEFAULT_SETTINGS.performanceMode;
let isCenterY = DEFAULT_SETTINGS.isCenterY;
let isMirrored = DEFAULT_SETTINGS.isMirrored;
let isSubtitleVisible = DEFAULT_SETTINGS.isSubtitleVisible;
let isShowFurigana = DEFAULT_SETTINGS.isShowFurigana;
let isKaraokeWipe = DEFAULT_SETTINGS.isKaraokeWipe;
let isSingerColors = DEFAULT_SETTINGS.isSingerColors;
let karaokeSong = null;
let karaokeMap = {};
let karaokeRafId = null;
let karaokeLastTs = 0;
let karaokeApplyQueued = false;
let isBgSlideshow = DEFAULT_SETTINGS.isBgSlideshow;
let bgSlideshowSec = DEFAULT_SETTINGS.bgSlideshowSec;
let bgSlideshowTimer = null;
let bgSlideshowTransition = DEFAULT_SETTINGS.bgSlideshowTransition;
let layoutYOffset = DEFAULT_SETTINGS.layoutYOffset;
let layoutXOffset = DEFAULT_SETTINGS.layoutXOffset;
let globalYOffset = DEFAULT_SETTINGS.globalYOffset;
let globalXOffset = DEFAULT_SETTINGS.globalXOffset;
let smallMvSizeMult = DEFAULT_SETTINGS.smallMvSizeMult;
let smallMvYOffset = DEFAULT_SETTINGS.smallMvYOffset;
let smallMvXOffset = DEFAULT_SETTINGS.smallMvXOffset;
let bgSizeValue = DEFAULT_SETTINGS.bgSizeValue;
let bgXOffset = DEFAULT_SETTINGS.bgXOffset;
let bgYOffset = DEFAULT_SETTINGS.bgYOffset;
let clockFormat24 = DEFAULT_SETTINGS.clockFormat24;
let clockShowSeconds = DEFAULT_SETTINGS.clockShowSeconds;
let clockShowTime = DEFAULT_SETTINGS.clockShowTime;
let useJST = DEFAULT_SETTINGS.useJST;
let clockTimeTop = DEFAULT_SETTINGS.clockTimeTop;
let clockDateFormat = DEFAULT_SETTINGS.clockDateFormat;
let clockWeekdayMode = DEFAULT_SETTINGS.clockWeekdayMode;
let isClockLocked = DEFAULT_SETTINGS.isClockLocked;
let clockSoloX = DEFAULT_SETTINGS.clockSoloX;
let clockSoloY = DEFAULT_SETTINGS.clockSoloY;
let isPlayerFolded = DEFAULT_SETTINGS.isPlayerFolded;
let visColor = '255, 255, 255';
let audioSensitivity = 1;
let playbackRate = 1;
let bgBrightness = DEFAULT_SETTINGS.bgBrightness;
let bgBlur = DEFAULT_SETTINGS.bgBlur;
let bgContrast = DEFAULT_SETTINGS.bgContrast;
let bgSaturation = DEFAULT_SETTINGS.bgSaturation;

let resizeTimer = null;
let currentLoadId = 0;
let bgGridOffset = 0;
let plOffset = 0;
let plSearchQuery = '';
let leftSubLang = DEFAULT_SETTINGS.leftSubLang;
let rightSubLang = DEFAULT_SETTINGS.rightSubLang;
let preferredLeftSubLang = DEFAULT_SETTINGS.leftSubLang;
let preferredRightSubLang = DEFAULT_SETTINGS.rightSubLang;
let subLayout = DEFAULT_SETTINGS.subLayout;
let subLayoutMode = DEFAULT_SETTINGS.subLayoutMode;
let currentSubtitles = { ja: null, romaji: null, en: null, ko: null, zh: null, id: null };
let subtitleLoadSeq = 0;
const subtitleCache = new Map();

let isBgMouseAnim = DEFAULT_SETTINGS.isBgMouseAnim;
let mouseX = 0;
let mouseY = 0;
let targetBgAnimX = 0;
let targetBgAnimY = 0;
let currentBgAnimX = 0;
let currentBgAnimY = 0;
let bgMouseSensitivity = 1;

let weContainerOpacityOverride = null;

function normalizeHotkeyValue(rawKey) {
    if (typeof rawKey !== 'string') return '';
    if (rawKey === ' ') return ' ';
    const trimmed = rawKey.trim().slice(0, 24);
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    if (lower === 'space' || lower === 'spacebar') return ' ';
    if (lower === 'left' || lower === 'arrowleft') return 'ArrowLeft';
    if (lower === 'right' || lower === 'arrowright') return 'ArrowRight';
    if (lower === 'up' || lower === 'arrowup') return 'ArrowUp';
    if (lower === 'down' || lower === 'arrowdown') return 'ArrowDown';
    if (lower === 'esc' || lower === 'escape') return 'Escape';
    return lower;
}

function codeToHotkeyValue(code) {
    if (typeof code !== 'string' || !code) return '';
    if (code === 'Space') return ' ';
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'ArrowUp' || code === 'ArrowDown') return code;
    const punct = {
        BracketLeft: '[',
        BracketRight: ']',
        Comma: ',',
        Period: '.',
        Slash: '/',
        Minus: '-',
        Equal: '='
    };
    return punct[code] || '';
}

let parallaxRafId = null;
let subRafId = null;
let subNextCueTimer = null;
let clockTimer = null;

let audioCtx = null;
let analyser = null;
let audioSource = null;
let visDataArray = null;
let visBufferLen = 0;
let isVisualizerInitialized = false;
let visRafId = null;
let visLastDrawTime = 0;

let builtinPresets = [];
let userPresets = [];

window.subState = {
    left: { currentIdx: -1, nextIdx: -1, mode: null, timeout: null, upcomingEl: null },
    right: { currentIdx: -1, nextIdx: -1, mode: null, timeout: null, upcomingEl: null }
};

/* ==========================================================================
   Security & Utility Helpers
   ========================================================================== */
function clampNum(val, min, max, fallback) {
    if (typeof val === 'number') {
        return Number.isFinite(val) ? Math.min(max, Math.max(min, val)) : fallback;
    }
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed === '') return fallback;
        const n = Number(trimmed);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    }
    return fallback;
}

function sanitizePlainObject(value, depth = 0) {
    if (value === null || typeof value !== 'object') {
        return value;
    }
    if (depth > 32) {
        return Array.isArray(value) ? [] : Object.create(null);
    }
    if (Array.isArray(value)) {
        return value.map((item) => sanitizePlainObject(item, depth + 1));
    }
    const clean = Object.create(null);
    for (const key of Object.keys(value)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        clean[key] = sanitizePlainObject(value[key], depth + 1);
    }
    return clean;
}

function hasTraversalSegment(pathStr) {
    return /(?:^|\/)\.\.(?:\/|$)/.test(pathStr);
}

function sanitizeAssetUrl(rawPath, allowFileUrl = false) {
    if (typeof rawPath !== 'string') return '';
    const trimmed = rawPath.trim();
    if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return '';

    const normalized = trimmed.replace(/\\/g, '/').replace(/^(?:\s|\.\/)+/, '').trim();
    if (!normalized) return '';
    const lower = normalized.toLowerCase();

    let onceDecoded;
    try {
        onceDecoded = decodeURIComponent(normalized);
    } catch {
        onceDecoded = normalized.replace(/%([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    }
    if (/[\u0000-\u001f\u007f]/.test(onceDecoded)) return '';

    let decoded = normalized;
    for (let i = 0; i < 4; i++) {
        let next;
        try {
            next = decodeURIComponent(decoded);
        } catch {
            next = decoded.replace(/%([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
        }
        if (next === decoded) break;
        decoded = next;
    }
    if (/[\u0000-\u001f\u007f]/.test(decoded)) return '';

    const decodedNormalized = decoded.replace(/\\/g, '/').replace(/^(?:\s|\.\/)+/, '').trim();
    if (!decodedNormalized) return '';
    const decodedLower = decodedNormalized.toLowerCase();

    if (hasTraversalSegment(normalized) || hasTraversalSegment(lower) || hasTraversalSegment(decodedNormalized) || hasTraversalSegment(decodedLower)) {
        return '';
    }
    if (
        lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:') || lower.startsWith('blob:') ||
        decodedLower.startsWith('javascript:') || decodedLower.startsWith('vbscript:') || decodedLower.startsWith('data:') || decodedLower.startsWith('blob:')
    ) {
        return '';
    }

    const schemeMatch = lower.match(/^([a-z][a-z0-9+.-]*):/) || decodedLower.match(/^([a-z][a-z0-9+.-]*):/);
    if (schemeMatch) {
        const scheme = schemeMatch[1];
        if (scheme === 'file') {
            return (allowFileUrl && lower.startsWith('file:///') && !lower.startsWith('file:////') && !decodedLower.startsWith('file:////'))
                ? normalized
                : '';
        }
        if (scheme === 'http' || scheme === 'https') {
            return (lower.startsWith('http://') || lower.startsWith('https://')) ? normalized : '';
        }
        return '';
    }

    if (normalized.startsWith('/') || decodedNormalized.startsWith('/')) {
        return '';
    }
    return normalized;
}

function encodeRelativeAssetUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return '';
    if (/^(?:blob:|data:|https?:\/\/|file:\/\/\/|idb-)/i.test(rawUrl)) return rawUrl;
    return rawUrl.replace(/\\/g, '/').split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function sanitizeDisplayImgUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return '';
    if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') {
        if (trimmed.startsWith(`blob:${location.origin}/`) && /^[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+$/i.test(trimmed)) {
            return trimmed;
        }
    }
    if (/^blob:(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?\/|file:\/\/\/|null\/)[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+$/i.test(trimmed)) {
        return trimmed;
    }
    return sanitizeAssetUrl(trimmed, true);
}

function sanitizeCssUrlValue(url) {
    if (!url || typeof url !== 'string') return 'none';
    const trimmed = url.trim();
    if (!trimmed || trimmed.toLowerCase() === 'none') return 'none';
    const validated = sanitizeDisplayImgUrl(trimmed);
    if (!validated || /["\r\n\f\\]/.test(validated)) return 'none';
    const safe = encodeRelativeAssetUrl(validated.replace(/\\/g, '/')).replace(/'/g, '%27');
    return `url("${safe}")`;
}

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function sanitizeSubHtml(rawHtml) {
    if (typeof rawHtml !== 'string' || !rawHtml) return '';
    return escapeHtml(rawHtml)
        .replace(/&lt;(\/?(?:ruby|rt|rp|b|i|u))&gt;/gi, '<$1>')
        .replace(/&lt;br\s*\/?&gt;/gi, '<br>');
}

function getSongKey(song) {
    if (!song || typeof song !== 'object') return '';
    if (song.customKey) return song.customKey;
    if (typeof song.title === 'object' && song.title !== null) {
        return song.title.ja || song.title.romaji || JSON.stringify(song.title);
    }
    return song.title || song.musicFile;
}

const KANA_ROMAJI_MAP = Object.freeze({
    'きゃ':'kya','きゅ':'kyu','きょ':'kyo','しゃ':'sha','しゅ':'shu','しょ':'sho','ちゃ':'cha','ちゅ':'chu','ちょ':'cho',
    'にゃ':'nya','にゅ':'nyu','にょ':'nyo','ひゃ':'hya','ひゅ':'hyu','ひょ':'hyo','みゃ':'mya','みゅ':'myu','みょ':'myo',
    'りゃ':'rya','りゅ':'ryu','りょ':'ryo','ぎゃ':'gya','ぎゅ':'gyu','ぎょ':'gyo','じゃ':'ja','じゅ':'ju','じょ':'jo',
    'びゃ':'bya','びゅ':'byu','びょ':'byo','ぴゃ':'pya','ぴゅ':'pyu','ぴょ':'pyo',
    'あ':'a','い':'i','う':'u','え':'e','お':'o','か':'ka','き':'ki','く':'ku','け':'ke','こ':'ko',
    'さ':'sa','し':'shi','す':'su','せ':'se','そ':'so','た':'ta','ち':'chi','つ':'tsu','て':'te','と':'to',
    'な':'na','に':'ni','ぬ':'nu','ね':'ne','の':'no','は':'ha','ひ':'hi','ふ':'fu','へ':'he','ほ':'ho',
    'ま':'ma','み':'mi','む':'mu','め':'me','も':'mo','や':'ya','ゆ':'yu','よ':'yo',
    'ら':'ra','り':'ri','る':'ru','れ':'re','ろ':'ro','わ':'wa','を':'o','ん':'n',
    'が':'ga','ぎ':'gi','ぐ':'gu','げ':'ge','ご':'go','ざ':'za','じ':'ji','ず':'zu','ぜ':'ze','ぞ':'zo',
    'だ':'da','ぢ':'ji','づ':'zu','で':'de','ど':'do','ば':'ba','び':'bi','ぶ':'bu','べ':'be','ぼ':'bo',
    'ぱ':'pa','ぴ':'pi','ぷ':'pu','ぺ':'pe','ぽ':'po','ぁ':'a','ぃ':'i','ぅ':'u','ぇ':'e','ぉ':'o',
    'ゃ':'ya','ゅ':'yu','ょ':'yo','っ':'','ー':''
});

function transliterateKanaToRomaji(str) {
    if (typeof str !== 'string' || !/[\u3040-\u30ff]/.test(str)) return str;
    const hira = str.replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
    let out = '';
    for (let i = 0; i < hira.length; i++) {
        const c = hira[i];
        const two = hira.slice(i, i + 2);
        if (c === 'っ' && i + 1 < hira.length) {
            const nextRom = KANA_ROMAJI_MAP[hira.slice(i + 1, i + 3)] || KANA_ROMAJI_MAP[hira[i + 1]] || '';
            if (nextRom && /^[a-z]/.test(nextRom)) out += nextRom[0];
            continue;
        }
        if (c === 'ー' && out.length > 0) {
            const last = out[out.length - 1];
            if ('aeiou'.includes(last)) out += last;
            continue;
        }
        if (KANA_ROMAJI_MAP[two]) {
            out += KANA_ROMAJI_MAP[two];
            i++;
        } else if (KANA_ROMAJI_MAP[c] !== undefined) {
            out += KANA_ROMAJI_MAP[c];
        } else {
            out += str[i];
        }
    }
    return out;
}

function getDisplayTitle(song) {
    if (!song) return 'Unknown Title';
    if (song.isCustomAudioTrack) return song.customLabel || t('customTrackTitle', 'Custom Audio Track');
    if (typeof song.title === 'object' && song.title !== null) {
        return song.title.ja || song.title.romaji || song.title.en || 'Unknown Title';
    }
    if (typeof song.title === 'string') {
        return song.title || 'Unknown Title';
    }
    return 'Unknown Title';
}

function getDisplayArtist(song) {
    if (!song) return 'Unknown Artist';
    if (song.isCustomAudioTrack || (song.isCustomMedia && !song.artist)) return t('customTrackArtist', 'Local File');
    if (typeof song.artist === 'object' && song.artist !== null) {
        return song.artist.ja || song.artist.romaji || song.artist.en || 'Unknown Artist';
    }
    if (typeof song.artist === 'string') {
        return song.artist || 'Unknown Artist';
    }
    return 'Unknown Artist';
}

function formatTime(sec) {
    if (isNaN(sec) || sec <= 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' + s : s}`;
}

function formatTotalTime(sec) {
    if (isNaN(sec) || sec <= 0) return '0:00:00';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const mStr = m < 10 ? '0' + m : String(m);
    const sStr = s < 10 ? '0' + s : String(s);
    return h > 0 ? `${h}:${mStr}:${sStr}` : `${m}:${sStr}`;
}

function isVideoMode() {
    return bgMode === 'song_mv_full' || bgMode === 'song_mv_small';
}

function getEffectiveMvUrl(song) {
    return (song && song.mv) || '';
}

function getVisibleBgOrder() {
    normalizeBgOrder();
    return bgOrder.filter((idx) => {
        const bgObj = availableBackgrounds[idx];
        const binKey = getBgBinKey(bgObj);
        return binKey && !deletedBgUrls.has(binKey) && !permanentlyDeletedBgUrls.has(binKey);
    });
}

function updateRestoreButtonsUI() {
    if (plRestoreSongsBtn) {
        const deletedSongCount = getRestorableDeletedSongs().length;
        if (deletedSongCount > 0) {
            plRestoreSongsBtn.style.display = 'inline-flex';
            plRestoreSongsBtn.innerHTML = `<i class="fas fa-trash-restore" aria-hidden="true" style="margin-right: 0.4vh;"></i>${escapeHtml(t('restoreSongsLabel', 'Restore'))} (${deletedSongCount})`;
            plRestoreSongsBtn.title = t('restoreSongsLabel', 'Restore');
        } else {
            plRestoreSongsBtn.style.display = 'none';
        }
    }
    if (bgRestoreBtn) {
        const deletedBgCount = getRestorableDeletedBgKeys().length;
        if (deletedBgCount > 0) {
            bgRestoreBtn.style.display = 'inline-flex';
            bgRestoreBtn.innerHTML = `<i class="fas fa-trash-restore" aria-hidden="true" style="margin-right: 0.4vh;"></i>${escapeHtml(t('restoreBgsLabel', 'Restore BGs'))} (${deletedBgCount})`;
            bgRestoreBtn.title = t('restoreBgsLabel', 'Restore BGs');
        } else {
            bgRestoreBtn.style.display = 'none';
        }
    }
}

function getCurrentImageUrl() {
    const idx = getEffectiveImageIndex();
    return availableBackgrounds[idx] ? availableBackgrounds[idx].bg : '';
}

function getSongDefaultBgIndex(song) {
    if (!song || typeof song !== 'object') return 0;
    if (typeof song.defaultBgKey === 'string' && song.defaultBgKey) {
        if (!deletedBgUrls.has(song.defaultBgKey) && !permanentlyDeletedBgUrls.has(song.defaultBgKey)) {
            const idx = availableBackgrounds.findIndex((b, i) => i >= 1 && b && getBgBinKey(b) === song.defaultBgKey);
            if (idx >= 1) return idx;
        }
    }
    if (typeof song.default_bg === 'number' && song.default_bg >= 1 && song.default_bg <= maxImageCount) {
        return song.default_bg;
    }
    return 0;
}

function getEffectiveImageIndex() {
    const song = playlist[currentIndex];
    let idx = (!isBgSlideshowActive() && chkUseDefaultBg && chkUseDefaultBg.checked && userChosenBgIndex >= 1)
        ? userChosenBgIndex
        : currentImageIndex;
    const defIdx = getSongDefaultBgIndex(song);
    if (!isBgSlideshowActive() && chkUseDefaultBg && chkUseDefaultBg.checked && defIdx >= 1) {
        idx = defIdx;
    }
    if (idx >= 1 && idx <= maxImageCount) {
        const binKey = getBgBinKey(availableBackgrounds[idx]);
        if (binKey && !deletedBgUrls.has(binKey) && !permanentlyDeletedBgUrls.has(binKey)) return idx;
    }
    const visible = getVisibleBgOrder();
    return visible.length > 0 ? visible[0] : (maxImageCount > 0 ? 1 : 0);
}

function clearPendingMvLoad() {
    mvLoadSeq++;
    if (mvLoadTimer) {
        clearTimeout(mvLoadTimer);
        mvLoadTimer = null;
    }
    if (typeof mvLoadAbort === 'function') {
        const abort = mvLoadAbort;
        mvLoadAbort = null;
        abort();
    }
    if (localVideo) {
        localVideo.onloadeddata = null;
        localVideo.onerror = null;
    }
}

/* ==========================================================================
   Performance Mode Engine (Efficient / Power)
   ========================================================================== */
function setPerformanceMode(mode, { save = true } = {}) {
    const target = PERF_MODES.includes(mode) ? mode : 'power';
    performanceMode = target;

    document.body.classList.remove('perf-efficient', 'perf-balanced', 'perf-power');
    document.body.classList.add(`perf-${target}`);

    if (target === 'efficient') {
        isBgSlideshow = false;
        syncBgSlideshowUI();
        isBgMouseAnim = false;
        if (chkBgMouseAnim) chkBgMouseAnim.checked = false;
        isKaraokeWipe = false;
        if (chkKaraokeWipe) chkKaraokeWipe.checked = false;
        isSingerColors = false;
        if (chkSingerColors) chkSingerColors.checked = false;
    }

    updateFilters();
    applyBgTransform();
    scheduleClockTick();
    refreshSubtitleScheduler();
    applyKaraokeState();
    applyFuriganaState();
    refreshBgSlideshow(true);

    if (isBgMouseAnim && !isWallpaperPaused) {
        ensureParallaxLoop();
    } else if (parallaxRafId) {
        cancelAnimationFrame(parallaxRafId);
        parallaxRafId = null;
        currentBgAnimX = 0;
        currentBgAnimY = 0;
        applyBgTransform();
    }

    if (save) {
        saveState();
    }
}

/* ==========================================================================
   State Serialization, Load & Save
   ========================================================================== */
function getDurationCache() {
    try {
        const raw = localStorage.getItem(STORAGE_DURATION_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? sanitizePlainObject(parsed) : Object.create(null);
    } catch {
        return Object.create(null);
    }
}

const MAX_DURATION_CACHE_ENTRIES = 500;
function saveDurationCache(cache) {
    try {
        const safe = (cache && typeof cache === 'object' && !Array.isArray(cache)) ? cache : {};
        const keys = Object.keys(safe);
        if (keys.length > MAX_DURATION_CACHE_ENTRIES) {
            for (const k of keys.slice(0, keys.length - MAX_DURATION_CACHE_ENTRIES)) {
                delete safe[k];
            }
        }
        localStorage.setItem(STORAGE_DURATION_KEY, JSON.stringify(safe));
    } catch (err) {
        console.warn('Duration cache write failed:', err);
    }
}

function serializePlaylistEntries(fallbackOrder = [], fallbackPrefs = {}) {
    return userPlaylists.map((pl) => ({
        id: pl.id,
        name: pl.name,
        isDefault: Boolean(pl.isDefault),
        order: Array.isArray(pl.order) ? [...pl.order] : [...fallbackOrder],
        prefs: pl.prefs && typeof pl.prefs === 'object' ? { ...pl.prefs } : { ...fallbackPrefs },
        currentSongKey: pl.currentSongKey || null
    }));
}

function saveUserPlaylists() {
    if (!userPlaylists.length) return;
    syncActivePlaylistFromRuntime();
    const { order: fallbackOrder, prefs: fallbackPrefs } = buildPlaylistRuntimeSnapshot();
    const payload = {
        updatedAt: Date.now(),
        activePlaylistId,
        deletedSongKeys: [...deletedSongKeys],
        permanentlyDeletedSongKeys: [...permanentlyDeletedSongKeys],
        playlists: serializePlaylistEntries(fallbackOrder, fallbackPrefs)
    };
    try {
        localStorage.setItem(STORAGE_PLAYLISTS_KEY, JSON.stringify(payload));
    } catch (err) {
        console.warn('Failed to persist user playlists:', err);
    }
    durableStoreSet('playlists', payload);
}

function captureStateSnapshot({ includePlaylists = true } = {}) {
    syncActivePlaylistFromRuntime();
    const { order: playlistOrder, prefs } = buildPlaylistRuntimeSnapshot();
    const snap = {
        performanceMode,
        prefs,
        playlistOrder,
        currentIndex,
        repeatMode,
        visEnabled: visCheckbox ? visCheckbox.checked : false,
        bgMode,
        currentImageIndex,
        userChosenBgIndex,
        currentBgKey: getBgBinKey(availableBackgrounds[currentImageIndex]) || '',
        userChosenBgKey: getBgBinKey(availableBackgrounds[userChosenBgIndex]) || '',
        bgOrderUrls: getBgOrderUrls(),
        useSongDefaultBgInSmallMv: chkUseDefaultBg ? chkUseDefaultBg.checked : true,
        volume: currentVolume,
        isMuted,
        layoutYOffset,
        layoutXOffset,
        layoutBaselineV2: true,
        layoutBaselineV3: true,
        globalYOffset,
        globalXOffset,
        smallMvSizeMult,
        smallMvYOffset,
        smallMvXOffset,
        bgSizeValue,
        bgXOffset,
        bgYOffset,
        isCenterY,
        isMirrored,
        isSubtitleVisible,
        isShowFurigana,
        isKaraokeWipe,
        isSingerColors,
        isBgSlideshow,
        bgSlideshowSec,
        bgSlideshowTransition,
        clockFormat24,        clockShowSeconds,
        clockShowTime,
        useJST,
        clockTimeTop,
        clockDateFormat,
        clockWeekdayMode,
        isClockLocked,
        clockSoloX,
        clockSoloY,
        leftSubLang: preferredLeftSubLang,
        rightSubLang: preferredRightSubLang,
        subLayout,
        subLayoutMode: subLayout,
        isShuffle,
        isPlayerFolded,
        resumeTime: pendingResume ? pendingResume.time : (audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0),
        wasPlaying: pendingResume ? pendingResume.play : isPlaying,
        uiSettingsOpen: Boolean(settingsWidget && settingsWidget.classList.contains('show')),
        uiPlaylistOpen: Boolean(playlistWidget && playlistWidget.classList.contains('show')),
        selectedPreset: (getSelectedPreset() || {}).name || savedPresetName,
        bgBrightness,
        bgSaturation,
        bgContrast,
        bgBlur,
        isBgMouseAnim
    };
    if (includePlaylists) {
        snap.playlists = serializePlaylistEntries(playlistOrder, prefs);
        snap.activePlaylistId = activePlaylistId;
        snap.deletedSongKeys = [...deletedSongKeys];
        snap.deletedBgUrls = [...deletedBgUrls];
        snap.permanentlyDeletedSongKeys = [...permanentlyDeletedSongKeys];
        snap.permanentlyDeletedBgUrls = [...permanentlyDeletedBgUrls];
        snap.playlistsUpdatedAt = Date.now();
        snap.uiLanguage = uiLanguage;
    }
    return snap;
}

function saveState() {
    if (!isAppInitialized) return;
    let stateObj = null;
    try {
        stateObj = captureStateSnapshot({ includePlaylists: true });
    } catch (err) {
        recordAppError('state.capture', err, null, 'warn');
        return;
    }
    try {
        localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(stateObj));
    } catch (err) {
        recordAppError('storage.writeState', err, null, 'warn');
    }
    durableStoreSet('state', stateObj);
    if (userPlaylists.length > 0) {
        const plPayload = {
            updatedAt: stateObj.playlistsUpdatedAt || Date.now(),
            activePlaylistId: stateObj.activePlaylistId,
            deletedSongKeys: stateObj.deletedSongKeys || [],
            permanentlyDeletedSongKeys: stateObj.permanentlyDeletedSongKeys || [],
            playlists: stateObj.playlists
        };
        try {
            localStorage.setItem(STORAGE_PLAYLISTS_KEY, JSON.stringify(plPayload));
        } catch (err) {
            recordAppError('storage.writePlaylists', err, null, 'warn');
        }
        durableStoreSet('playlists', plPayload);
    }
}

function syncBgFilterDisplays() {
    const filterMap = {
        'bg-brightness-display': bgBrightness,
        'bg-saturation-display': bgSaturation,
        'bg-contrast-display': bgContrast,
        'bg-blur-display': bgBlur
    };
    for (const [id, val] of Object.entries(filterMap)) {
        const el = document.getElementById(id);
        if (el) el.innerText = val;
    }
}

function syncAllUiControls() {
    document.body.classList.remove('perf-efficient', 'perf-balanced', 'perf-power');
    document.body.classList.add(`perf-${performanceMode}`);

    if (visCheckbox) visCheckbox.checked = Boolean(visCheckbox.checked);
    if (chkBgMouseAnim) chkBgMouseAnim.checked = isBgMouseAnim;
    if (chkUseDefaultBg) chkUseDefaultBg.checked = chkUseDefaultBg.checked;

    const radio = document.querySelector(`input[name="bg-mode"][value="${bgMode}"]`);
    if (radio) radio.checked = true;
    if (imageNavContainer) {
        imageNavContainer.style.display = (bgMode === 'image' || bgMode === 'song_mv_small') ? 'flex' : 'none';
    }

    if (layoutYDisplay) layoutYDisplay.innerText = layoutYOffset;
    if (layoutXDisplay) layoutXDisplay.innerText = layoutXOffset;
    if (globalYDisplay) globalYDisplay.innerText = globalYOffset;
    if (globalXDisplay) globalXDisplay.innerText = globalXOffset;
    if (mvSizeDisplay) mvSizeDisplay.innerText = `${smallMvSizeMult.toFixed(2)}x`;
    if (mvYDisplay) mvYDisplay.innerText = smallMvYOffset;
    if (mvXDisplay) mvXDisplay.innerText = smallMvXOffset;
    if (bgSizeDisplay) bgSizeDisplay.innerText = `${(bgSizeValue / 100).toFixed(2)}X`;
    if (bgXDisplay) bgXDisplay.innerText = String(50 - bgXOffset);
    if (bgYDisplay) bgYDisplay.innerText = String(bgYOffset - 50);

    syncBgFilterDisplays();

    if (centerYCheckbox) centerYCheckbox.checked = isCenterY;
    if (mirrorLayoutCheckbox) mirrorLayoutCheckbox.checked = isMirrored;
    if (chkShowFurigana) chkShowFurigana.checked = isShowFurigana;
    if (chkKaraokeWipe) chkKaraokeWipe.checked = isKaraokeWipe;
    if (chkSingerColors) chkSingerColors.checked = isSingerColors;
    syncBgSlideshowUI();
    applyKaraokeState();
    if (chkClock24h) chkClock24h.checked = clockFormat24;
    if (chkClockSec) chkClockSec.checked = clockShowSeconds;
    if (chkClockTime) chkClockTime.checked = clockShowTime;
    if (chkClockJst) chkClockJst.checked = useJST;
    if (chkClockOrder) chkClockOrder.checked = clockTimeTop;
    if (chkClockLock) chkClockLock.checked = isClockLocked;
    syncDateFormatButtonUI();
    clockWeekdayBtns.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.weekday === clockWeekdayMode);
    });

    if (playerWidget && playerFoldBtn) {
        if (isPlayerFolded) {
            playerWidget.classList.add('absorbed');
            playerFoldBtn.classList.remove('active');
        } else {
            playerWidget.classList.remove('absorbed');
            playerFoldBtn.classList.add('active');
        }
        playerFoldBtn.setAttribute('aria-pressed', String(!isPlayerFolded));
    }

    cancelVolumeFade();
    if (audio) {
        audio.volume = isMuted ? 0 : Math.max(0, Math.min(1, currentVolume * maxVolumeScale));
    }
    updateVolumeUI(currentVolume);
    updateLangButtonVisibility();
    renderPlaylistDropdown();
    updateFilters();
    updateLayoutPosition();
    updateShuffleBtnUI();
    updateRepeatBtnUI();
    updateSubtitleUI();
    applyFuriganaState();
    applySubtitleUI();
    applyBgPosition();
    updateJSTClock();
    syncClockSoloState();
    renderBgGrid();
    if (isAppInitialized) refreshBgSlideshow(true);
}

function migrateLayoutBaselineV2(stateObj) {
    if (!stateObj || typeof stateObj !== 'object' || stateObj.layoutBaselineV2 === true) {
        return false;
    }
    stateObj.layoutBaselineV2 = true;
    return true;
}

function migrateLayoutBaselineV3(stateObj) {
    if (!stateObj || typeof stateObj !== 'object' || Array.isArray(stateObj) || stateObj.layoutBaselineV3 === true) {
        return false;
    }
    if (stateObj.layoutXOffset === -7 || stateObj.layoutXOffset === 7) stateObj.layoutXOffset = 0;
    if (stateObj.layoutYOffset === -7 || stateObj.layoutYOffset === 7) stateObj.layoutYOffset = 0;
    if (stateObj.marginBottom === -7 || stateObj.marginBottom === 7) stateObj.marginBottom = 0;
    if (stateObj.smallMvYOffset === 2) stateObj.smallMvYOffset = 0;
    if (stateObj.bgContrast === 60 || stateObj.bgContrast === 50 || stateObj.bgContrast === undefined) {
        stateObj.bgContrast = 52;
    }
    stateObj.performanceMode = 'power';
    stateObj.layoutBaselineV2 = true;
    stateObj.layoutBaselineV3 = true;
    return true;
}

function rebuildPlaylistFromMaster() {
    const activeCustomTrack = playlist.find((s) => s && s.isCustomAudioTrack) || null;
    if (allMasterSongs.length === 0) {
        playlist = activeCustomTrack ? [activeCustomTrack] : [];
        basePlaylistOrder = playlist.map((s) => getSongKey(s));
        return;
    }
    const filtered = allMasterSongs.filter((s) => {
        const k = getSongKey(s);
        return !deletedSongKeys.has(k) && !permanentlyDeletedSongKeys.has(k);
    });
    if (filtered.length === 0) {
        deletedSongKeys.clear();
        permanentlyDeletedSongKeys.clear();
        playlist = allMasterSongs.map((s) => ({ ...s }));
    } else {
        playlist = filtered.map((s) => ({ ...s }));
    }
    if (activeCustomTrack) {
        playlist.unshift(activeCustomTrack);
    }
    basePlaylistOrder = playlist.map((s) => getSongKey(s));
}

function applyStateObject(rawState, { preserveUserPlaylists = false, playlistsAndDeletesOnly = false } = {}) {
    if (!rawState || typeof rawState !== 'object' || Array.isArray(rawState)) return;
    const s = sanitizePlainObject(rawState);
    if (!playlistsAndDeletesOnly) migrateLayoutBaselineV2(s);

    if (!preserveUserPlaylists) {
        const masterKeys = allMasterSongs.length > 0 ? new Set(allMasterSongs.map((m) => getSongKey(m))) : null;
        const isWeDirSongKey = (k) => typeof k === 'string' && k.startsWith('we-dir:');
        const isWeDirBgKey = (k) => typeof k === 'string' && /^file:\/\/\//i.test(k);
        if (Array.isArray(s.permanentlyDeletedSongKeys)) {
            permanentlyDeletedSongKeys = new Set(s.permanentlyDeletedSongKeys.filter((k) => typeof k === 'string' && k.length > 0 && (!masterKeys || masterKeys.has(k) || (!isAppInitialized && isWeDirSongKey(k)))));
        }
        if (Array.isArray(s.deletedSongKeys)) {
            deletedSongKeys = new Set(s.deletedSongKeys.filter((k) => typeof k === 'string' && k.length > 0 && !permanentlyDeletedSongKeys.has(k) && (!masterKeys || masterKeys.has(k) || (!isAppInitialized && isWeDirSongKey(k)))));
        }
        if (Array.isArray(s.deletedSongKeys) || Array.isArray(s.permanentlyDeletedSongKeys)) {
            rebuildPlaylistFromMaster();
        }
        const validBgKeys = maxImageCount > 0 ? new Set(availableBackgrounds.slice(1, maxImageCount + 1).map((b) => getBgBinKey(b)).filter(Boolean)) : null;
        if (Array.isArray(s.permanentlyDeletedBgUrls)) {
            permanentlyDeletedBgUrls = new Set(s.permanentlyDeletedBgUrls.map(normalizeLegacyBgUrl).filter((u) => typeof u === 'string' && u.length > 0 && (!validBgKeys || validBgKeys.has(u) || (!isAppInitialized && isWeDirBgKey(u)))));
        }
        if (Array.isArray(s.deletedBgUrls)) {
            deletedBgUrls = new Set(s.deletedBgUrls.map(normalizeLegacyBgUrl).filter((u) => typeof u === 'string' && u.length > 0 && !permanentlyDeletedBgUrls.has(u) && (!validBgKeys || validBgKeys.has(u) || (!isAppInitialized && isWeDirBgKey(u)))));
        }
        if ((Array.isArray(s.deletedBgUrls) || Array.isArray(s.permanentlyDeletedBgUrls)) && maxImageCount > 0 && getVisibleBgOrder().length === 0) {
            deletedBgUrls.clear();
            permanentlyDeletedBgUrls.clear();
        }
    }

    const prevShuffle = isShuffle;
    if (s.isShuffle !== undefined) isShuffle = Boolean(s.isShuffle);

    const hasPlaylistsPayload = !preserveUserPlaylists && Array.isArray(s.playlists) && s.playlists.length > 0;
    let appliedPlaylistsPayload = false;
    if (hasPlaylistsPayload) {
        const normalizedList = [];
        const seenIds = new Set();
        s.playlists.slice(0, MAX_PLAYLISTS).forEach((rawPl, idx) => {
            const entry = normalizePlaylistEntry(rawPl, idx);
            if (entry && !seenIds.has(entry.id)) {
                seenIds.add(entry.id);
                normalizedList.push(entry);
            }
        });
        if (normalizedList.length > 0) {
            appliedPlaylistsPayload = true;
            if (!normalizedList.some((pl) => pl.isDefault)) {
                normalizedList[0].isDefault = true;
            }
            userPlaylists = normalizedList;
            const requestedId = typeof s.activePlaylistId === 'string' ? s.activePlaylistId : '';
            const targetPl = userPlaylists.find((pl) => pl.id === requestedId) || userPlaylists[0];
            activePlaylistId = targetPl.id;
            const resolvedIdx = applyPlaylistEntryToRuntime(targetPl);
            if (playlist.length > 0) {
                const matchedKey = Boolean(
                    targetPl.currentSongKey &&
                    playlist[resolvedIdx] &&
                    getSongKey(playlist[resolvedIdx]) === targetPl.currentSongKey
                );
                if (matchedKey) {
                    currentIndex = resolvedIdx;
                } else if (Number.isInteger(s.currentIndex) && s.currentIndex >= 0 && s.currentIndex < playlist.length) {
                    currentIndex = s.currentIndex;
                } else {
                    currentIndex = resolvedIdx;
                }
            }
        }
    } else if (preserveUserPlaylists && s.isShuffle !== undefined && isShuffle !== prevShuffle) {
        if (isShuffle) shuffleSelectedSongs();
        else restoreBasePlaylistOrder();
    }

    if (playlistsAndDeletesOnly) {
        if (!appliedPlaylistsPayload) {
            const actPl = getActivePlaylistObj();
            const resolvedIdx = actPl ? applyPlaylistEntryToRuntime(actPl) : -1;
            if (Number.isInteger(resolvedIdx) && resolvedIdx >= 0 && resolvedIdx < playlist.length) {
                currentIndex = resolvedIdx;
            } else if (currentIndex < 0 || currentIndex >= playlist.length) {
                currentIndex = playlist.length > 0 ? 0 : -1;
            }
        }
        return;
    }

    if (!appliedPlaylistsPayload && !preserveUserPlaylists) {
        if (Array.isArray(s.playlistOrder) && playlist.length > 0) {
            playlist.sort((a, b) => {
                let idxA = s.playlistOrder.indexOf(getSongKey(a));
                let idxB = s.playlistOrder.indexOf(getSongKey(b));
                if (idxA === -1) idxA = Number.MAX_SAFE_INTEGER;
                if (idxB === -1) idxB = Number.MAX_SAFE_INTEGER;
                return idxA - idxB;
            });
        }

        const hasPrefs = Boolean(s.prefs && typeof s.prefs === 'object' && !Array.isArray(s.prefs));
        playlist.forEach((song) => {
            const key = getSongKey(song);
            if (hasPrefs && Object.prototype.hasOwnProperty.call(s.prefs, key) && s.prefs[key] !== undefined) {
                song.selected = Boolean(s.prefs[key]);
            } else if (song.selected === undefined) {
                song.selected = song.default !== false;
            }
        });

        ensureInitialPlaylist();
        if (Array.isArray(s.playlistOrder) || hasPrefs) {
            syncActivePlaylistFromRuntime();
        }
        if (isShuffle && playlist.length > 0) {
            shuffleSelectedSongs();
        }
    }

    if (s.performanceMode === 'balanced') {
        performanceMode = 'power';
    } else if (PERF_MODES.includes(s.performanceMode)) {
        performanceMode = s.performanceMode;
    }
    if (!appliedPlaylistsPayload && !preserveUserPlaylists && Number.isInteger(s.currentIndex) && s.currentIndex >= 0 && s.currentIndex < playlist.length) {
        currentIndex = s.currentIndex;
    }
    if (!appliedPlaylistsPayload && playlist.length > 0 && playlist.every((song) => song && song.selected === undefined)) {
        const actPl = getActivePlaylistObj();
        if (actPl) applyPlaylistEntryToRuntime(actPl);
    }
    if (currentIndex < 0 || currentIndex >= playlist.length) {
        const firstSel = playlist.findIndex((song) => song && song.selected);
        currentIndex = firstSel >= 0 ? firstSel : (playlist.length > 0 ? 0 : -1);
    }
    if (s.repeatMode === 1 || s.repeatMode === 2) repeatMode = s.repeatMode;
    if (s.visEnabled !== undefined && visCheckbox && visContainer) {
        visCheckbox.checked = Boolean(s.visEnabled);
        syncVisualizerVisibility();
    }
    if (s.isBgMouseAnim !== undefined) isBgMouseAnim = Boolean(s.isBgMouseAnim);
    if (typeof s.bgMode === 'string') {
        if (s.bgMode === 'song_bg' || s.bgMode === 'static' || s.bgMode === 'image') bgMode = 'image';
        else if (s.bgMode === 'song_mv' || s.bgMode === 'song_mv_full') bgMode = 'song_mv_full';
        else if (s.bgMode === 'song_mv_small') bgMode = 'song_mv_small';
    }
    if (typeof s.currentBgKey === 'string' && s.currentBgKey) {
        const normCurrentBgKey = normalizeLegacyBgUrl(s.currentBgKey);
        const ci = availableBackgrounds.findIndex((b, i) => i >= 1 && getBgBinKey(b) === normCurrentBgKey);
        if (ci >= 1) {
            currentImageIndex = ci;
            pendingCurrentBgKey = '';
        } else {
            pendingCurrentBgKey = normCurrentBgKey;
            if (s.currentImageIndex !== undefined) {
                const maxIdx = maxImageCount > 0 ? maxImageCount : 100000;
                currentImageIndex = Math.floor(clampNum(s.currentImageIndex, 1, maxIdx, currentImageIndex));
            }
        }
    } else {
        pendingCurrentBgKey = '';
        if (s.currentImageIndex !== undefined) {
            const maxIdx = maxImageCount > 0 ? maxImageCount : 100000;
            const idx = clampNum(s.currentImageIndex, 1, maxIdx, currentImageIndex);
            currentImageIndex = Math.floor(idx);
        }
    }
    if (typeof s.userChosenBgKey === 'string' && s.userChosenBgKey) {
        const normChosenBgKey = normalizeLegacyBgUrl(s.userChosenBgKey);
        const ui = availableBackgrounds.findIndex((b, i) => i >= 1 && getBgBinKey(b) === normChosenBgKey);
        if (ui >= 1) {
            userChosenBgIndex = ui;
            pendingUserChosenBgKey = '';
        } else {
            pendingUserChosenBgKey = normChosenBgKey;
            if (s.userChosenBgIndex !== undefined) {
                const maxIdx = maxImageCount > 0 ? maxImageCount : 100000;
                userChosenBgIndex = Math.floor(clampNum(s.userChosenBgIndex, 1, maxIdx, userChosenBgIndex));
            }
        }
    } else {
        pendingUserChosenBgKey = '';
        if (s.userChosenBgIndex !== undefined) {
            const maxIdx = maxImageCount > 0 ? maxImageCount : 100000;
            const uIdx = clampNum(s.userChosenBgIndex, 1, maxIdx, userChosenBgIndex);
            userChosenBgIndex = Math.floor(uIdx);
        }
    }
    if (s.bgOrderUrls === null) {
        pendingBgOrderUrls = null;
        resetBgOrder();
        pendingBgOrderUrls = null;
        pendingCurrentBgKey = '';
        pendingUserChosenBgKey = '';
    } else if (Array.isArray(s.bgOrderUrls)) {
        const normOrder = s.bgOrderUrls.map(normalizeLegacyBgUrl);
        pendingBgOrderUrls = normOrder;
        if (maxImageCount > 0) {
            applyBgOrderUrls(normOrder);
        }
    }
    if (s.useSongDefaultBgInSmallMv !== undefined && chkUseDefaultBg) {
        chkUseDefaultBg.checked = Boolean(s.useSongDefaultBgInSmallMv);
    }
    if (s.volume !== undefined && !earlyVolumeBuffered) currentVolume = clampNum(s.volume, 0, 1, currentVolume);
    if (s.isMuted !== undefined && !earlyVolumeBuffered) isMuted = Boolean(s.isMuted);
    if (s.layoutYOffset !== undefined) layoutYOffset = clampNum(s.layoutYOffset, -50, 50, layoutYOffset);
    else if (s.marginBottom !== undefined) layoutYOffset = clampNum(s.marginBottom, -50, 50, layoutYOffset);
    if (s.layoutXOffset !== undefined) layoutXOffset = clampNum(s.layoutXOffset, -50, 50, layoutXOffset);
    if (s.globalYOffset !== undefined) globalYOffset = clampNum(s.globalYOffset, -100, 100, globalYOffset);
    if (s.globalXOffset !== undefined) globalXOffset = clampNum(s.globalXOffset, -100, 100, globalXOffset);
    if (s.smallMvSizeMult !== undefined) smallMvSizeMult = clampNum(s.smallMvSizeMult, 0.3, 2, smallMvSizeMult);
    if (s.smallMvYOffset !== undefined) smallMvYOffset = clampNum(s.smallMvYOffset, -100, 100, smallMvYOffset);
    if (s.smallMvXOffset !== undefined) smallMvXOffset = clampNum(s.smallMvXOffset, -100, 100, smallMvXOffset);
    if (s.bgSizeValue !== undefined) bgSizeValue = clampNum(s.bgSizeValue, 100, 300, bgSizeValue);
    if (isBgMouseAnim && bgSizeValue < 105) bgSizeValue = 105;
    if (s.bgXOffset !== undefined) bgXOffset = clampNum(s.bgXOffset, 0, 100, bgXOffset);
    if (s.bgYOffset !== undefined) bgYOffset = clampNum(s.bgYOffset, 0, 100, bgYOffset);
    if (s.bgBrightness !== undefined) bgBrightness = clampNum(s.bgBrightness, 0, 100, bgBrightness);
    if (s.bgSaturation !== undefined) bgSaturation = clampNum(s.bgSaturation, 0, 100, bgSaturation);
    if (s.bgContrast !== undefined) bgContrast = clampNum(s.bgContrast, 0, 100, bgContrast);
    if (s.bgBlur !== undefined) bgBlur = clampNum(s.bgBlur, 0, 50, bgBlur);
    if (s.isCenterY !== undefined) isCenterY = Boolean(s.isCenterY);
    if (s.isMirrored !== undefined) isMirrored = Boolean(s.isMirrored);
    if (s.isPlayerFolded !== undefined) {
        isPlayerFolded = Boolean(s.isPlayerFolded);
        if (isPlayerFolded) {
            if (playlistWidget) playlistWidget.classList.remove('show');
            closePlaylistDropdown();
            closePlaylistOsk();
            if (typeof closePlaylistSearchOsk === 'function') closePlaylistSearchOsk();
        }
    }
    if (s.closeSettingsOnLoad) {
        if (settingsWidget) settingsWidget.classList.remove('show');
        if (settingsBtn) {
            settingsBtn.classList.remove('active');
            settingsBtn.setAttribute('aria-expanded', 'false');
        }
        closePresetDropdown();
        if (presetOsk) presetOsk.style.display = 'none';
        if (presetKbdBtn) {
            presetKbdBtn.classList.remove('active');
            presetKbdBtn.setAttribute('aria-expanded', 'false');
        }
        if (playlistWidget) playlistWidget.classList.remove('show');
        closePlaylistDropdown();
        closePlaylistOsk();
        if (typeof closePlaylistSearchOsk === 'function') closePlaylistSearchOsk();
        creditModal?.classList.remove('show');
    }
    if (!isAppInitialized) {
        if (!(pendingWeProps && pendingWeProps.ui_language !== undefined) && typeof s.uiLanguage === 'string' && UI_LANGS.includes(s.uiLanguage)) {
            uiLanguage = s.uiLanguage;
        }
        if (typeof s.selectedPreset === 'string') {
            const rawPreset = s.selectedPreset.slice(0, 48);
            savedPresetName = (rawPreset === 'Balanced (Recommended)' || rawPreset === 'Power (Max Visuals)')
                ? 'Power (Recommended)'
                : rawPreset;
        }
        if (s.resumeTime !== undefined || s.wasPlaying !== undefined) {
            pendingResume = {
                time: clampNum(s.resumeTime, 0, 86400, 0),
                play: Boolean(s.wasPlaying)
            };
        }
        if (s.uiSettingsOpen === true && settingsWidget) {
            settingsWidget.classList.add('show');
            settingsBtn?.classList.add('active');
            settingsBtn?.setAttribute('aria-expanded', 'true');
        }
        if (s.uiPlaylistOpen === true && !isPlayerFolded && playlistWidget) {
            playlistWidget.classList.add('show');
        }
    }
    // Detect legacy saved state from before dual-track layout integration
    const isLegacyState = (s.subLayout === undefined && s.subLayoutMode === undefined);

    if (s.isSubtitleVisible !== undefined) {
        // If legacy state had subtitles disabled, enable so subtitles display cleanly
        isSubtitleVisible = isLegacyState ? true : Boolean(s.isSubtitleVisible);
    } else if (!isAppInitialized && isLegacyState) {
        isSubtitleVisible = DEFAULT_SETTINGS.isSubtitleVisible;
    }
    if (s.isShowFurigana !== undefined) isShowFurigana = Boolean(s.isShowFurigana);
    if (s.isKaraokeWipe !== undefined) isKaraokeWipe = Boolean(s.isKaraokeWipe);
    if (s.isSingerColors !== undefined) isSingerColors = Boolean(s.isSingerColors);
    if (s.isBgSlideshow !== undefined) isBgSlideshow = Boolean(s.isBgSlideshow);
    if (s.bgSlideshowSec !== undefined) bgSlideshowSec = Math.round(clampNum(s.bgSlideshowSec, 5, 120, bgSlideshowSec));
    if (s.bgSlideshowTransition && BG_SLIDESHOW_TRANSITIONS.some((tr) => tr.id === s.bgSlideshowTransition)) {
        bgSlideshowTransition = s.bgSlideshowTransition;
    }
    if (s.hideFurigana !== undefined) isShowFurigana = !Boolean(s.hideFurigana);
    if (s.leftSubLang !== undefined) {
        leftSubLang = SUB_LANGS.includes(s.leftSubLang) ? s.leftSubLang : null;
    }
    if (s.rightSubLang !== undefined) {
        rightSubLang = SUB_LANGS.includes(s.rightSubLang) ? s.rightSubLang : null;
    }

    const layoutVal = s.subLayoutMode || s.subLayout;
    if (layoutVal === 'stacked' || layoutVal === 'side-by-side') {
        subLayout = layoutVal;
        subLayoutMode = layoutVal;
    } else {
        subLayout = DEFAULT_SETTINGS.subLayout;
        subLayoutMode = DEFAULT_SETTINGS.subLayoutMode;
    }

    // Clean migration for legacy saved states only (preserve explicit modern user preference on either side)
    if (isLegacyState) {
        if (!leftSubLang || leftSubLang === 'romaji') {
            leftSubLang = 'ja';
            rightSubLang = 'romaji';
        } else if (!rightSubLang) {
            rightSubLang = leftSubLang === 'ja' ? 'romaji' : 'ja';
        }
    } else if (leftSubLang && leftSubLang === rightSubLang) {
        rightSubLang = null;
    }
    preferredLeftSubLang = leftSubLang;
    preferredRightSubLang = rightSubLang;
    if (s.clockFormat24 !== undefined) clockFormat24 = Boolean(s.clockFormat24);
    if (s.clockShowSeconds !== undefined) clockShowSeconds = Boolean(s.clockShowSeconds);
    if (s.clockShowTime !== undefined) clockShowTime = Boolean(s.clockShowTime);
    if (s.useJST !== undefined) useJST = Boolean(s.useJST);
    if (s.clockTimeTop !== undefined) clockTimeTop = Boolean(s.clockTimeTop);
    if (CLOCK_DATE_FORMATS.includes(s.clockDateFormat)) clockDateFormat = s.clockDateFormat;
    if (s.clockWeekdayMode === 'auto') clockWeekdayMode = 'short';
    else if (CLOCK_WEEKDAY_MODES.includes(s.clockWeekdayMode)) clockWeekdayMode = s.clockWeekdayMode;
    if (s.isClockLocked !== undefined) {
        isClockLocked = Boolean(s.isClockLocked);
    } else if (s.isClockTransparentSolo !== undefined) {
        isClockLocked = !Boolean(s.isClockTransparentSolo);
    }
    if (s.clockSoloX !== undefined) clockSoloX = clampNum(s.clockSoloX, -100, 100, 0);
    if (s.clockSoloY !== undefined) clockSoloY = clampNum(s.clockSoloY, -100, 100, 0);
    if (isClockLocked) {
        clockSoloX = 0;
        clockSoloY = 0;
    }

    syncAllUiControls();
    scheduleClockTick();
    if (isBgMouseAnim && !isWallpaperPaused) {
        ensureParallaxLoop();
    } else if (parallaxRafId) {
        cancelAnimationFrame(parallaxRafId);
        parallaxRafId = null;
        currentBgAnimX = 0;
        currentBgAnimY = 0;
        applyBgTransform();
    }
}

function loadState() {
    let raw = null;
    let rawPlaylists = null;
    try {
        raw = localStorage.getItem(STORAGE_STATE_KEY);
        rawPlaylists = localStorage.getItem(STORAGE_PLAYLISTS_KEY);
    } catch (err) {
        recordAppError('storage.readState', err, null, 'warn');
    }

    let playlistsDoc = null;
    if (rawPlaylists) {
        try {
            const parsedPl = JSON.parse(rawPlaylists);
            if (parsedPl && typeof parsedPl === 'object' && Array.isArray(parsedPl.playlists) && parsedPl.playlists.length > 0) {
                playlistsDoc = sanitizePlainObject(parsedPl);
            }
        } catch {}
    }

    if (!raw) {
        if (playlistsDoc) {
            applyStateObject({
                ...DEFAULT_SETTINGS,
                playlists: playlistsDoc.playlists,
                activePlaylistId: playlistsDoc.activePlaylistId,
                deletedSongKeys: Array.isArray(playlistsDoc.deletedSongKeys) ? playlistsDoc.deletedSongKeys : undefined,
                permanentlyDeletedSongKeys: Array.isArray(playlistsDoc.permanentlyDeletedSongKeys) ? playlistsDoc.permanentlyDeletedSongKeys : undefined
            });
        } else {
            applyStateObject(DEFAULT_SETTINGS);
        }
        return;
    }
    try {
        const rawParsed = JSON.parse(raw);
        if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
            throw new Error('Invalid state shape');
        }
        const parsed = sanitizePlainObject(rawParsed);
        if (migrateLayoutBaselineV3(parsed)) {
            try {
                localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(parsed));
            } catch {}
        } else {
            migrateLayoutBaselineV2(parsed);
        }
        if (playlistsDoc) {
            const statePlLen = Array.isArray(parsed.playlists) ? parsed.playlists.length : 0;
            const stateUpdated = typeof parsed.playlistsUpdatedAt === 'number' ? parsed.playlistsUpdatedAt : 0;
            const docUpdated = typeof playlistsDoc.updatedAt === 'number' ? playlistsDoc.updatedAt : 0;
            if (statePlLen === 0 || docUpdated >= stateUpdated) {
                parsed.playlists = playlistsDoc.playlists;
                parsed.activePlaylistId = playlistsDoc.activePlaylistId || parsed.activePlaylistId;
                if (Array.isArray(playlistsDoc.deletedSongKeys)) {
                    parsed.deletedSongKeys = playlistsDoc.deletedSongKeys;
                }
                if (Array.isArray(playlistsDoc.permanentlyDeletedSongKeys)) {
                    parsed.permanentlyDeletedSongKeys = playlistsDoc.permanentlyDeletedSongKeys;
                }
            }
        }
        applyStateObject(parsed);
    } catch (err) {
        recordAppError('storage.corruptState', err, null, 'warn');
        isResettingSettings = true;
        try {
            localStorage.removeItem(STORAGE_STATE_KEY);
        } catch {} finally {
            isResettingSettings = false;
        }
        durableStoreDelete('state');
        userPlaylists = [];
        activePlaylistId = 'default';
        closePlaylistDropdown();
        if (playlistsDoc) {
            applyStateObject({
                ...DEFAULT_SETTINGS,
                playlists: playlistsDoc.playlists,
                activePlaylistId: playlistsDoc.activePlaylistId,
                deletedSongKeys: Array.isArray(playlistsDoc.deletedSongKeys) ? playlistsDoc.deletedSongKeys : undefined,
                permanentlyDeletedSongKeys: Array.isArray(playlistsDoc.permanentlyDeletedSongKeys) ? playlistsDoc.permanentlyDeletedSongKeys : undefined
            });
        } else {
            applyStateObject(DEFAULT_SETTINGS);
        }
    }
}

let isResettingSettings = false;
try {
    const _origStorageRemoveItem = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function(key) {
        _origStorageRemoveItem.apply(this, arguments);
        if (this !== localStorage) return;
        if (key === STORAGE_STATE_KEY) {
            durableStoreDelete('state');
            if (!isResettingSettings && typeof loadState === 'function') loadState();
        } else if (key === STORAGE_PLAYLISTS_KEY) {
            durableStoreDelete('playlists');
        } else if (key === STORAGE_PRESETS_KEY) {
            durableStoreDelete('presets');
        }
    };
    const _origStorageClear = Storage.prototype.clear;
    Storage.prototype.clear = function() {
        _origStorageClear.apply(this, arguments);
        if (this !== localStorage) return;
        durableStoreClear();
    };
} catch {}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const flushAllDurable = () => {
        if (!isAppInitialized || isResettingSettings) return;
        saveState();
        saveUserPlaylists();
        if (typeof saveUserPresets === 'function') saveUserPresets();
    };
    window.addEventListener('pagehide', flushAllDurable);
    window.addEventListener('beforeunload', flushAllDurable);
}

/* ==========================================================================
   Startup Initialization (Manifest & Duration Cache -> Zero SSD Storm)
   ========================================================================== */
function checkImageExists(url) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = encodeRelativeAssetUrl(url);
    });
}

let pendingBgOrderUrls = null;
let pendingCurrentBgKey = '';
let pendingUserChosenBgKey = '';

function rebuildAvailableBackgrounds({ selectNewBgUrl = '' } = {}) {
    const oldCurrentKey = pendingCurrentBgKey || getBgBinKey(availableBackgrounds[currentImageIndex]);
    const oldChosenKey = pendingUserChosenBgKey || getBgBinKey(availableBackgrounds[userChosenBgIndex]);
    const oldOrderKeys = Array.isArray(pendingBgOrderUrls) && pendingBgOrderUrls.length > 0
        ? pendingBgOrderUrls
        : bgOrder.map((idx) => getBgBinKey(availableBackgrounds[idx])).filter(Boolean);

    const diskBgUrls = new Set(
        diskCustomBgs.map((b) => String(b?.bg || '').replace(/\\/g, '/').toLowerCase()).filter(Boolean)
    );
    const seenBuiltinUrls = new Set();
    const dedupedBuiltins = [];
    for (const b of builtinBackgrounds) {
        const key = String(b?.bg || '').replace(/\\/g, '/').toLowerCase();
        if (!key || seenBuiltinUrls.has(key) || diskBgUrls.has(key)) continue;
        seenBuiltinUrls.add(key);
        dedupedBuiltins.push(b);
    }
    availableBackgrounds = [
        { bg: '', thumb: '' },
        ...dedupedBuiltins,
        ...diskCustomBgs,
        ...weDirBgs,
        ...idbCustomBgs
    ];
    maxImageCount = Math.max(0, availableBackgrounds.length - 1);
    if (maxImageCount > 0 && getVisibleBgOrder().length === 0) {
        deletedBgUrls.clear();
        permanentlyDeletedBgUrls.clear();
    }
    if (oldOrderKeys.length > 0) {
        applyBgOrderUrls(oldOrderKeys);
        if (isAppInitialized) {
            pendingBgOrderUrls = null;
        }
    } else {
        normalizeBgOrder();
    }

    if (selectNewBgUrl) {
        const addedIdx = availableBackgrounds.findIndex((b, idx) => idx >= 1 && b && b.bg === selectNewBgUrl);
        if (addedIdx >= 1) {
            currentImageIndex = addedIdx;
            userChosenBgIndex = addedIdx;
            pendingCurrentBgKey = '';
            pendingUserChosenBgKey = '';
            if (chkUseDefaultBg) chkUseDefaultBg.checked = false;
            const visPos = getVisibleBgOrder().indexOf(addedIdx);
            if (visPos >= 0) {
                const slot = visPos;
                bgGridOffset = Math.min(slot - (slot % 2), getBgGridMaxOffset());
            }
        }
    } else {
        if (oldCurrentKey) {
            const ci = availableBackgrounds.findIndex((b, idx) => idx >= 1 && getBgBinKey(b) === oldCurrentKey);
            if (ci >= 1) {
                currentImageIndex = ci;
                if (pendingCurrentBgKey === oldCurrentKey) pendingCurrentBgKey = '';
            }
        }
        if (oldChosenKey) {
            const ui = availableBackgrounds.findIndex((b, idx) => idx >= 1 && getBgBinKey(b) === oldChosenKey);
            if (ui >= 1) {
                userChosenBgIndex = ui;
                if (pendingUserChosenBgKey === oldChosenKey) pendingUserChosenBgKey = '';
            }
        }
        const visible = getVisibleBgOrder();
        const fallbackIdx = visible.length > 0 ? visible[0] : (maxImageCount > 0 ? 1 : 0);
        const curBgKey = (currentImageIndex >= 1 && currentImageIndex <= maxImageCount) ? getBgBinKey(availableBackgrounds[currentImageIndex]) : '';
        if (currentImageIndex < 1 || currentImageIndex > maxImageCount || (curBgKey && (deletedBgUrls.has(curBgKey) || permanentlyDeletedBgUrls.has(curBgKey)))) {
            currentImageIndex = fallbackIdx;
        }
        const chosenBgKey = (userChosenBgIndex >= 1 && userChosenBgIndex <= maxImageCount) ? getBgBinKey(availableBackgrounds[userChosenBgIndex]) : '';
        if (userChosenBgIndex < 1 || userChosenBgIndex > maxImageCount || (chosenBgKey && (deletedBgUrls.has(chosenBgKey) || permanentlyDeletedBgUrls.has(chosenBgKey)))) {
            userChosenBgIndex = fallbackIdx;
        }
    }

    if (isAppInitialized) {
        renderBgGrid();
        if (bgMode === 'image' || bgMode === 'song_mv_small') applyBackground();
        if (selectNewBgUrl) refreshBgSlideshow(true);
        updateRestoreButtonsUI();
    }
}

async function initBackgrounds() {
    builtinBackgrounds = [];
    availableBackgrounds = [{ bg: '', thumb: '' }];
    try {
        const res = await fetch('bg_manifest.json');
        if (res.ok) {
            const manifest = await res.json();
            if (Array.isArray(manifest) && manifest.length > 0) {
                builtinBackgrounds = manifest
                    .filter((entry) => entry && typeof entry === 'object')
                    .map((entry) => {
                        const bg = sanitizeAssetUrl(entry.bg || '');
                        const thumb = sanitizeAssetUrl(entry.thumb || entry.bg || '');
                        const rawSp = entry.sprite;
                        let sprite = null;
                        if (rawSp && typeof rawSp === 'object') {
                            const spUrl = sanitizeAssetUrl(rawSp.url || '');
                            const cols = Number(rawSp.cols);
                            const rows = Number(rawSp.rows);
                            const col = Number(rawSp.col);
                            const row = Number(rawSp.row);
                            if (
                                spUrl &&
                                Number.isInteger(cols) && cols >= 1 && cols <= 64 &&
                                Number.isInteger(rows) && rows >= 1 && rows <= 64 &&
                                Number.isInteger(col) && col >= 0 && col < cols &&
                                Number.isInteger(row) && row >= 0 && row < rows
                            ) {
                                sprite = { url: spUrl, cols, rows, col, row };
                            }
                        }
                        return sprite ? { bg, thumb, sprite } : { bg, thumb };
                    })
                    .filter((entry) => entry.bg !== '');
                rebuildAvailableBackgrounds();
                // Manifest is authoritative; avoid probing custom bg168+ or shifted built-in indices.
                return;
            }
        }
    } catch {
        // Fallback to sequential probing below if bg_manifest.json is unavailable
    }
    await probeExtraBackgrounds(1);
}

async function probeExtraBackgrounds(startIdx) {
    const knownUrls = new Set(
        [...builtinBackgrounds, ...diskCustomBgs]
            .map((b) => String(b?.bg || '').replace(/\\/g, '/').toLowerCase())
            .filter(Boolean)
    );
    let idx = startIdx;
    let added = 0;
    while (added < MAX_EXTRA_BG_PROBES) {
        const numStr = `bg${String(idx).padStart(3, '0')}`;
        let foundBg = null;
        for (const ext of BG_EXTENSIONS) {
            const candidate = `background/${numStr}.${ext}`;
            if (await checkImageExists(candidate)) {
                foundBg = candidate;
                break;
            }
        }
        if (!foundBg) break;
        const normKey = foundBg.toLowerCase();
        if (knownUrls.has(normKey)) {
            idx++;
            continue;
        }
        knownUrls.add(normKey);
        builtinBackgrounds.push({ bg: foundBg, thumb: foundBg });
        idx++;
        added++;
    }
    if (added > 0) {
        rebuildAvailableBackgrounds();
        renderBgGrid();
    }
}

let localDiskApiToken = '';
function apiFetchHeaders(extra = {}) {
    const h = { 'X-SongPlayer-Request': '1', ...extra };
    if (localDiskApiToken) h['X-SongPlayer-Token'] = localDiskApiToken;
    return h;
}

async function refreshLocalDiskApiToken() {
    try {
        const res = await fetch('custom_manifest.json', { cache: 'no-store' });
        if (!res || !res.ok) return '';
        if (isHttpOrigin() && res.headers?.get('x-songplayer-disk-api') === '1') {
            localDiskApiAvailable = true;
        }
        const tok = (res.headers?.get('x-songplayer-api-token') || '').trim();
        if (tok) localDiskApiToken = tok;
        return tok;
    } catch {
        return '';
    }
}

async function readApiErrorReason(res) {
    try {
        const data = await res.json();
        if (data && typeof data.error === 'string' && data.error) {
            return data.error.slice(0, 48);
        }
    } catch {}
    return '';
}

function formatDiskSaveError(err, failStep = '') {
    const base = t('errSaveSongFailed', 'Failed to save song (check file format, size limit, or max custom song count).');
    const detail = (err && err.message ? String(err.message) : String(failStep || '')).trim().slice(0, 120);
    return detail ? `${base} [${detail}]` : base;
}

const urlSha256Cache = new Map();

const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function createSha256Stream() {
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    const block = new Uint8Array(64);
    let blockLen = 0;
    let totalBytes = 0;
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    const compress = (src, off) => {
        for (let i = 0; i < 16; i++) {
            const p = off + i * 4;
            W[i] = ((src[p] << 24) | (src[p + 1] << 16) | (src[p + 2] << 8) | src[p + 3]) >>> 0;
        }
        for (let i = 16; i < 64; i++) {
            const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
            const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
            W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
        }
        let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
        for (let i = 0; i < 64; i++) {
            const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
            const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (S0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }
        H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
        H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    };
    return {
        update(chunk) {
            if (!chunk || !chunk.length) return;
            totalBytes += chunk.length;
            let pos = 0;
            if (blockLen > 0) {
                const need = 64 - blockLen;
                if (chunk.length < need) {
                    block.set(chunk, blockLen);
                    blockLen += chunk.length;
                    return;
                }
                block.set(chunk.subarray(0, need), blockLen);
                compress(block, 0);
                blockLen = 0;
                pos = need;
            }
            while ((pos + 64) <= chunk.length) {
                compress(chunk, pos);
                pos += 64;
            }
            if (pos < chunk.length) {
                block.set(chunk.subarray(pos), 0);
                blockLen = chunk.length - pos;
            }
        },
        digestHex() {
            block[blockLen++] = 0x80;
            if (blockLen > 56) {
                block.fill(0, blockLen, 64);
                compress(block, 0);
                blockLen = 0;
            }
            block.fill(0, blockLen, 56);
            const bitLenHi = Math.floor((totalBytes * 8) / 0x100000000);
            const bitLenLo = (totalBytes * 8) >>> 0;
            const dv = new DataView(block.buffer);
            dv.setUint32(56, bitLenHi, false);
            dv.setUint32(60, bitLenLo, false);
            compress(block, 0);
            let hex = '';
            for (let i = 0; i < 8; i++) hex += H[i].toString(16).padStart(8, '0');
            return hex;
        }
    };
}

function sha256HexFallback(bytes) {
    const stream = createSha256Stream();
    if (bytes && bytes.length) stream.update(bytes);
    return stream.digestHex();
}

async function computeBlobSha256(blobOrBytes) {
    if (!blobOrBytes) return '';
    try {
        if (blobOrBytes instanceof Uint8Array || blobOrBytes instanceof ArrayBuffer) {
            const buf = blobOrBytes instanceof Uint8Array ? blobOrBytes : new Uint8Array(blobOrBytes);
            if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
                const digest = await crypto.subtle.digest('SHA-256', buf);
                const out = new Uint8Array(digest);
                let hex = '';
                for (let i = 0; i < out.length; i++) hex += out[i].toString(16).padStart(2, '0');
                return hex;
            }
            return sha256HexFallback(buf);
        }
        if (typeof Blob !== 'undefined' && blobOrBytes instanceof Blob) {
            if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function' && blobOrBytes.size <= 16 * 1024 * 1024) {
                const buf = new Uint8Array(await blobOrBytes.arrayBuffer());
                const digest = await crypto.subtle.digest('SHA-256', buf);
                const out = new Uint8Array(digest);
                let hex = '';
                for (let i = 0; i < out.length; i++) hex += out[i].toString(16).padStart(2, '0');
                return hex;
            }
            const CHUNK = 256 * 1024;
            const stream = createSha256Stream();
            for (let off = 0; off < blobOrBytes.size; off += CHUNK) {
                const slice = blobOrBytes.slice(off, Math.min(blobOrBytes.size, off + CHUNK));
                stream.update(new Uint8Array(await slice.arrayBuffer()));
            }
            return stream.digestHex();
        }
        return '';
    } catch {
        return '';
    }
}

async function fetchUrlSha256AndSize(url) {
    const safe = sanitizeAssetUrl(url, false);
    if (!safe) return null;
    if (urlSha256Cache.has(safe)) return urlSha256Cache.get(safe);
    try {
        const res = await fetch(encodeRelativeAssetUrl(safe));
        if (!res.ok) return null;
        const blob = await res.blob();
        const sha256 = await computeBlobSha256(blob);
        if (!sha256) return null;
        const info = { sha256, size: blob.size };
        if (urlSha256Cache.size > 1000) urlSha256Cache.clear();
        urlSha256Cache.set(safe, info);
        return info;
    } catch {
        return null;
    }
}

async function uploadFileToDiskServerChunked(kind, blob, fileName) {
    const beginUrl = `/api/custom/file/begin?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(fileName || 'file')}`;
    let beginRes = await fetch(beginUrl, { method: 'POST', headers: apiFetchHeaders() });
    if (beginRes.status === 403 && isHttpOrigin()) {
        const prevTok = localDiskApiToken;
        const freshTok = await refreshLocalDiskApiToken();
        if (freshTok && (freshTok !== prevTok || !prevTok)) {
            beginRes = await fetch(beginUrl, { method: 'POST', headers: apiFetchHeaders() });
        }
    }
    if (!beginRes.ok) {
        const reason = await readApiErrorReason(beginRes);
        const err = new Error(`upload ${kind} begin: HTTP ${beginRes.status}${reason ? ` (${reason})` : ''}`);
        err.statusCode = beginRes.status;
        throw err;
    }
    const beginData = await beginRes.json();
    const uploadId = beginData && typeof beginData.uploadId === 'string' ? beginData.uploadId : '';
    if (!beginData || !beginData.ok || !uploadId) {
        throw new Error(`upload ${kind}: Invalid begin response`);
    }
    try {
        for (let off = 0; off < blob.size; off += CHUNKED_UPLOAD_SLICE_BYTES) {
            const slice = blob.slice(off, Math.min(blob.size, off + CHUNKED_UPLOAD_SLICE_BYTES));
            const chunkRes = await fetch(`/api/custom/file/chunk?uploadId=${encodeURIComponent(uploadId)}`, {
                method: 'POST',
                headers: apiFetchHeaders(),
                body: slice
            });
            if (!chunkRes.ok) {
                const reason = await readApiErrorReason(chunkRes);
                const err = new Error(`upload ${kind} chunk: HTTP ${chunkRes.status}${reason ? ` (${reason})` : ''}`);
                err.statusCode = chunkRes.status;
                throw err;
            }
        }
        const finishRes = await fetch(`/api/custom/file/finish?uploadId=${encodeURIComponent(uploadId)}`, {
            method: 'POST',
            headers: apiFetchHeaders()
        });
        if (!finishRes.ok) {
            const reason = await readApiErrorReason(finishRes);
            const err = new Error(`upload ${kind} finish: HTTP ${finishRes.status}${reason ? ` (${reason})` : ''}`);
            err.statusCode = finishRes.status;
            throw err;
        }
        const data = await finishRes.json();
        if (!data || !data.ok || typeof data.path !== 'string' || !data.path) {
            throw new Error(`upload ${kind}: Invalid finish response`);
        }
        return {
            path: data.path,
            sha256: typeof data.sha256 === 'string' ? data.sha256 : '',
            size: Number.isFinite(Number(data.size)) ? Number(data.size) : blob.size,
            deduplicated: Boolean(data.deduplicated)
        };
    } catch (err) {
        try {
            await fetch(`/api/custom/file/abort?uploadId=${encodeURIComponent(uploadId)}`, {
                method: 'POST',
                headers: apiFetchHeaders()
            });
        } catch {}
        throw err;
    }
}

async function uploadFileToDiskServerMeta(kind, fileOrBlob, fileName) {
    if (typeof Blob !== 'undefined' && fileOrBlob instanceof Blob && fileOrBlob.size > CHUNKED_UPLOAD_THRESHOLD_BYTES) {
        return uploadFileToDiskServerChunked(kind, fileOrBlob, fileName);
    }
    const url = `/api/custom/file?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(fileName || 'file')}`;
    let res = await fetch(url, {
        method: 'POST',
        headers: apiFetchHeaders(),
        body: fileOrBlob
    });
    if (res.status === 403 && isHttpOrigin()) {
        const prevTok = localDiskApiToken;
        const freshTok = await refreshLocalDiskApiToken();
        if (freshTok && (freshTok !== prevTok || !prevTok)) {
            res = await fetch(url, {
                method: 'POST',
                headers: apiFetchHeaders(),
                body: fileOrBlob
            });
        }
    }
    if (!res.ok) {
        const reason = await readApiErrorReason(res);
        const err = new Error(`upload ${kind}: HTTP ${res.status}${reason ? ` (${reason})` : ''}`);
        err.statusCode = res.status;
        throw err;
    }
    const data = await res.json();
    if (!data || !data.ok || typeof data.path !== 'string' || !data.path) {
        throw new Error(`upload ${kind}: Invalid upload response`);
    }
    return {
        path: data.path,
        sha256: typeof data.sha256 === 'string' ? data.sha256 : '',
        size: Number(data.size) || 0,
        deduplicated: Boolean(data.deduplicated)
    };
}

async function uploadFileToDiskServer(kind, fileOrBlob, fileName) {
    const meta = await uploadFileToDiskServerMeta(kind, fileOrBlob, fileName);
    return meta.path;
}

function cleanupDiskServerPaths(paths) {
    if (!localDiskApiAvailable || !Array.isArray(paths) || paths.length === 0) return Promise.resolve();
    return fetch('/api/custom/cleanup', {
        method: 'POST',
        headers: apiFetchHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ paths })
    }).catch(() => {});
}

function buildDiskSongObj(rec) {
    if (!rec || typeof rec !== 'object' || !rec.id) return null;
    const musicFile = sanitizeAssetUrl(rec.musicFile || '');
    if (!musicFile) return null;
    const rawMusicFile = `disk-audio:${rec.id}`;
    delete karaokeMap[rawMusicFile];
    if (rec.karaokeData && typeof rec.karaokeData === 'object') {
        const validated = validateKaraokeData({ songs: { [rawMusicFile]: rec.karaokeData } });
        if (validated[rawMusicFile]) {
            karaokeMap[rawMusicFile] = validated[rawMusicFile];
        }
    }
    const subtitle = {};
    if (rec.subtitle && typeof rec.subtitle === 'object') {
        for (const lang of SUB_LANGS) {
            const subPath = sanitizeAssetUrl(rec.subtitle[lang] || '');
            if (subPath) subtitle[lang] = subPath;
        }
    }
    const baseTitle = typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim()
        : (typeof rec.audioName === 'string' ? stripFileExt(rec.audioName) : 'Custom Track');
    return {
        customKey: `disk-song:${rec.id}`,
        title: baseTitle,
        artist: typeof rec.artist === 'string' ? rec.artist.trim() : '',
        musicFile,
        rawMusicFile,
        audioName: typeof rec.audioName === 'string' && rec.audioName ? rec.audioName : baseTitle,
        coverImage: sanitizeAssetUrl(rec.coverImage || ''),
        mv: sanitizeAssetUrl(rec.mv || ''),
        mvAsAudio: Boolean(rec.mvAsAudio),
        karaokeData: rec.karaokeData || null,
        durationSec: (typeof rec.durationSec === 'number' && Number.isFinite(rec.durationSec) && rec.durationSec > 0) ? rec.durationSec : undefined,
        defaultBgKey: typeof rec.defaultBgKey === 'string' ? rec.defaultBgKey.trim() : '',
        subtitle,
        genericSubtitle: '',
        default: true,
        isCustomMedia: true,
        isDiskCustom: true,
        diskId: rec.id,
        audioSha256: typeof rec.audioSha256 === 'string' ? rec.audioSha256 : '',
        audioSize: Number(rec.audioSize) || 0,
        coverSha256: typeof rec.coverSha256 === 'string' ? rec.coverSha256 : '',
        mvSha256: typeof rec.mvSha256 === 'string' ? rec.mvSha256 : ''
    };
}

async function hydrateCustomMediaFromDisk({ deferRebuild = false } = {}) {
    diskCustomBgs = [];
    diskCustomSongs = [];
    const proto = window.location?.protocol || '';
    const isHttp = proto === 'http:' || proto === 'https:';
    try {
        const res = await fetch('custom_manifest.json', isHttp ? { cache: 'no-store' } : undefined);
        if (!res || !res.ok) return;
        if (isHttp && res.headers?.get('x-songplayer-disk-api') === '1') {
            localDiskApiAvailable = true;
            const tok = (res.headers?.get('x-songplayer-api-token') || '').trim();
            if (tok) localDiskApiToken = tok;
        }
        const parsed = sanitizePlainObject(await res.json());
        if (Array.isArray(parsed.bgs)) {
            for (const b of parsed.bgs) {
                if (!b || typeof b !== 'object' || !b.id) continue;
                const bg = sanitizeAssetUrl(b.bg || '');
                if (!bg || /\.svg(?:$|[?#])/i.test(bg)) continue;
                diskCustomBgs.push({
                    bg,
                    thumb: bg,
                    name: typeof b.name === 'string' && b.name ? b.name : 'Custom BG',
                    isDiskCustom: true,
                    diskId: b.id,
                    fileSha256: typeof b.fileSha256 === 'string' ? b.fileSha256 : '',
                    fileSize: Number(b.fileSize) || 0
                });
            }
        }
        if (Array.isArray(parsed.songs)) {
            for (const s of parsed.songs) {
                const obj = buildDiskSongObj(s);
                if (obj) diskCustomSongs.push(obj);
            }
        }
        if (!deferRebuild) rebuildAvailableBackgrounds();
    } catch {
        // Optional file in pure Workshop mode
    }
}

async function hydrateCustomMediaFromIdb({ deferRebuild = false } = {}) {
    if (isHttpOrigin() || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    try {
        const [bgRecsRaw, songRecsRaw] = await Promise.all([
            idbGetAll('custom_bgs'),
            idbGetAll('custom_songs')
        ]);
        const bgRecs = [...bgRecsRaw].sort((a, b) => ((a?.createdAt || 0) - (b?.createdAt || 0)));
        const songRecs = [...songRecsRaw].sort((a, b) => ((a?.createdAt || 0) - (b?.createdAt || 0)));
        idbCustomBgs = [];
        for (const rec of bgRecs) {
            if (!rec || !rec.id || !(rec.blob instanceof Blob)) continue;
            if (String(rec.blob.type || '').toLowerCase().includes('svg') || String(rec.mime || '').toLowerCase().includes('svg') || rec.blob.size > MAX_IMAGE_BYTES) continue;
            const prevUrl = idbBgObjectUrls.get(rec.id);
            if (prevUrl) try { URL.revokeObjectURL(prevUrl); } catch {}
            const url = URL.createObjectURL(rec.blob);
            idbBgObjectUrls.set(rec.id, url);
            idbCustomBgs.push({
                bg: url,
                thumb: url,
                name: typeof rec.name === 'string' && rec.name ? rec.name : 'Custom BG',
                isIdbCustom: true,
                idbId: rec.id,
                fileSha256: typeof rec.fileSha256 === 'string' ? rec.fileSha256 : '',
                fileSize: Number(rec.fileSize) || rec.blob.size
            });
        }
        if (!deferRebuild) rebuildAvailableBackgrounds();

        idbCustomSongs = [];
        for (const rec of songRecs) {
            if (rec && rec.isBuiltinOverride) continue;
            if (!rec || !rec.id || !(rec.audioBlob instanceof Blob)) continue;
            const urls = idbSongObjectUrls.get(rec.id) || [];
            urls.forEach((u) => { try { URL.revokeObjectURL(u); } catch {} });
            const audioUrl = URL.createObjectURL(rec.audioBlob);
            const coverValid = rec.coverBlob instanceof Blob
                && !String(rec.coverBlob.type || '').toLowerCase().includes('svg')
                && rec.coverBlob.size <= MAX_IMAGE_BYTES;
            const coverUrl = coverValid ? URL.createObjectURL(rec.coverBlob) : '';
            const mvUrl = (rec.mvBlob instanceof Blob) ? URL.createObjectURL(rec.mvBlob) : '';
            const createdUrls = [audioUrl, coverUrl, mvUrl].filter(Boolean);
            idbSongObjectUrls.set(rec.id, createdUrls);

            const subtitle = {};
            if (rec.srtMap && typeof rec.srtMap === 'object') {
                for (const lang of SUB_LANGS) {
                    const txt = rec.srtMap[lang];
                    if (typeof txt === 'string' && txt.trim()) {
                        const key = `idb-srt:${rec.id}:${lang}`;
                        subtitle[lang] = key;
                        inlineSrtRegistry.set(key, txt);
                    }
                }
            }
            let genericSubtitle = '';
            if (Object.keys(subtitle).length === 0 && typeof rec.srtText === 'string' && rec.srtText.trim()) {
                genericSubtitle = `idb-srt:${rec.id}`;
                inlineSrtRegistry.set(genericSubtitle, rec.srtText);
            }
            if (rec.karaokeData && typeof rec.karaokeData === 'object') {
                const validated = validateKaraokeData({ songs: { [`idb-audio:${rec.id}`]: rec.karaokeData } });
                if (validated[`idb-audio:${rec.id}`]) {
                    karaokeMap[`idb-audio:${rec.id}`] = validated[`idb-audio:${rec.id}`];
                }
            }
            const baseTitle = typeof rec.title === 'string' && rec.title.trim()
                ? rec.title.trim()
                : (typeof rec.audioName === 'string' ? rec.audioName.replace(/\.[^/.]+$/, '') : 'Custom Track');
            idbCustomSongs.push({
                customKey: `idb-song:${rec.id}`,
                title: baseTitle,
                artist: typeof rec.artist === 'string' ? rec.artist.trim() : '',
                musicFile: audioUrl,
                rawMusicFile: `idb-audio:${rec.id}`,
                coverImage: coverUrl,
                mv: mvUrl,
                durationSec: (typeof rec.durationSec === 'number' && Number.isFinite(rec.durationSec) && rec.durationSec > 0) ? rec.durationSec : undefined,
                defaultBgKey: typeof rec.defaultBgKey === 'string' ? rec.defaultBgKey.trim() : '',
                subtitle,
                genericSubtitle,
                default: true,
                isCustomMedia: true,
                isIdbCustom: true,
                idbId: rec.id,
                audioSha256: typeof rec.audioSha256 === 'string' ? rec.audioSha256 : '',
                audioSize: Number(rec.audioSize) || rec.audioBlob.size,
                coverSha256: typeof rec.coverSha256 === 'string' ? rec.coverSha256 : '',
                mvSha256: typeof rec.mvSha256 === 'string' ? rec.mvSha256 : '',
                _idbSrtMap: rec.srtMap || null,
                _idbSrtText: rec.srtText || ''
            });
        }
    } catch (err) {
        console.warn('Custom IndexedDB media hydration failed:', err);
    }
}

let rebuildSongsChain = Promise.resolve();

function rebuildAllMasterSongs(opts = {}) {
    const run = rebuildSongsChain.then(() => rebuildAllMasterSongsImpl(opts));
    rebuildSongsChain = run.catch(() => {});
    return run;
}

async function rebuildAllMasterSongsImpl({ selectNewKeys = [] } = {}) {
    const prevSong = playlist[currentIndex] || null;
    const prevKey = prevSong ? getSongKey(prevSong) : '';
    const activePl = typeof getActivePlaylistObj === 'function' ? getActivePlaylistObj() : null;
    const prefs = (activePl && activePl.prefs) ? activePl.prefs : {};
    const newKeySet = new Set(selectNewKeys);

    const curSelMap = Object.create(null);
    playlist.forEach((s) => { curSelMap[getSongKey(s)] = Boolean(s.selected); });
    const curOrderKeys = playlist.map((s) => getSongKey(s));

    allMasterSongs = [...builtinMasterSongs, ...diskCustomSongs, ...weDirMvSongs, ...idbCustomSongs];
    const validMasterMap = new Map(allMasterSongs.map((m) => [getSongKey(m), m]));

    const orderedKeys = [];
    const seen = new Set();
    for (const k of curOrderKeys) {
        if (validMasterMap.has(k) && !deletedSongKeys.has(k) && !permanentlyDeletedSongKeys.has(k) && !seen.has(k)) {
            orderedKeys.push(k);
            seen.add(k);
        }
    }
    for (const m of allMasterSongs) {
        const k = getSongKey(m);
        if (!deletedSongKeys.has(k) && !permanentlyDeletedSongKeys.has(k) && !seen.has(k)) {
            orderedKeys.push(k);
            seen.add(k);
        }
    }

    const activeCustomTrack = playlist.find((s) => s && s.isCustomAudioTrack) || null;
    playlist = orderedKeys.map((k) => {
        const copy = { ...validMasterMap.get(k) };
        if (Object.prototype.hasOwnProperty.call(curSelMap, k)) {
            copy.selected = curSelMap[k];
        } else if (Object.prototype.hasOwnProperty.call(prefs, k)) {
            copy.selected = Boolean(prefs[k]);
        } else if (newKeySet.has(k)) {
            copy.selected = true;
        } else {
            copy.selected = copy.default !== false;
        }
        return copy;
    });
    if (playlist.length === 0 && allMasterSongs.length > 0) {
        deletedSongKeys.clear();
        permanentlyDeletedSongKeys.clear();
        playlist = allMasterSongs.map((m) => ({
            ...m,
            selected: m.default !== false
        }));
    }
    if (!playlist.some((s) => s.selected) && playlist.length > 0) {
        playlist[0].selected = true;
    }
    if (activeCustomTrack) playlist.unshift(activeCustomTrack);
    if (!isShuffle) {
        basePlaylistOrder = playlist.map((s) => getSongKey(s));
    } else {
        const presentSet = new Set(playlist.map((s) => getSongKey(s)));
        const nextBase = basePlaylistOrder.filter((k) => presentSet.has(k));
        const baseSet = new Set(nextBase);
        for (const k of presentSet) {
            if (!baseSet.has(k)) {
                nextBase.push(k);
                baseSet.add(k);
            }
        }
        basePlaylistOrder = nextBase;
    }

    let activeTrackRemoved = false;
    if (prevKey) {
        const newIdx = playlist.findIndex((s) => getSongKey(s) === prevKey);
        if (newIdx >= 0) {
            currentIndex = newIdx;
        } else {
            currentIndex = 0;
            activeTrackRemoved = true;
        }
    } else if (currentIndex >= playlist.length) {
        currentIndex = 0;
    }

    if (isAppInitialized) {
        try { await extractAudioDurations(); } catch {}
        if (typeof syncActivePlaylistFromRuntime === 'function') syncActivePlaylistFromRuntime();
        if (activeTrackRemoved && playlist.length > 0 && typeof loadSong === 'function') {
            const loaded = await loadSong(0);
            if (loaded) {
                if (isPlaying && !isWallpaperPaused && typeof playSong === 'function') playSong();
                else if (isPlaying && typeof pauseSong === 'function') pauseSong();
            }
        } else if (activeTrackRemoved && playlist.length === 0 && isPlaying && typeof pauseSong === 'function') {
            pauseSong();
        }
        if (typeof renderPlaylist === 'function') renderPlaylist();
        if (typeof updateRestoreButtonsUI === 'function') updateRestoreButtonsUI();
        if (typeof updateLangButtonVisibility === 'function') updateLangButtonVisibility();
        if (typeof updateSubtitlesData === 'function') updateSubtitlesData();
        saveState();
    }
}

async function extractAudioDurations() {
    const cache = getDurationCache();
    let cacheDirty = false;
    for (const song of playlist) {
        if (typeof song.durationSec === 'number' && song.durationSec > 0) {
            continue;
        }
        const durKey = song.rawMusicFile || song.musicFile;
        const canCacheDur = Boolean(durKey && !String(durKey).startsWith('blob:'));
        const cachedDur = canCacheDur && Object.prototype.hasOwnProperty.call(cache, durKey) ? cache[durKey] : undefined;
        if (typeof cachedDur === 'number' && cachedDur > 0) {
            song.durationSec = cachedDur;
            const masterHit = allMasterSongs.find((m) => getSongKey(m) === getSongKey(song));
            if (masterHit) masterHit.durationSec = cachedDur;
            continue;
        }
        await new Promise((resolve) => {
            const tempAudio = new Audio();
            tempAudio.preload = 'metadata';
            let settled = false;
            let watchdog = null;
            const onMeta = () => {
                if (settled) return;
                song.durationSec = Number.isFinite(tempAudio.duration) ? tempAudio.duration : 0;
                if (song.durationSec > 0) {
                    const masterHit = allMasterSongs.find((m) => getSongKey(m) === getSongKey(song));
                    if (masterHit) masterHit.durationSec = song.durationSec;
                    if (canCacheDur) {
                        cache[durKey] = song.durationSec;
                        cacheDirty = true;
                    }
                }
                cleanup();
            };
            const onErr = () => {
                if (settled) return;
                song.durationSec = 0;
                cleanup();
            };
            const cleanup = () => {
                if (settled) return;
                settled = true;
                if (watchdog) {
                    clearTimeout(watchdog);
                    watchdog = null;
                }
                tempAudio.removeEventListener('loadedmetadata', onMeta);
                tempAudio.removeEventListener('error', onErr);
                tempAudio.removeAttribute('src');
                try { tempAudio.load(); } catch {}
                resolve();
            };
            watchdog = setTimeout(() => {
                if (settled) return;
                song.durationSec = 0;
                cleanup();
            }, 2000);
            tempAudio.addEventListener('loadedmetadata', onMeta);
            tempAudio.addEventListener('error', onErr);
            tempAudio.src = encodeRelativeAssetUrl(song.musicFile);
        });
    }
    if (cacheDirty) saveDurationCache(cache);
    return cacheDirty;
}

function normalizeDataJsonSongs(rawSongs, allowFileUrl = false) {
    return (Array.isArray(rawSongs) ? rawSongs : [])
        .filter((raw) => raw && typeof raw === 'object' && !Array.isArray(raw))
        .map((raw) => {
            const song = sanitizePlainObject(raw);
            song.rawMusicFile = song.musicFile || '';
            song.mv = sanitizeAssetUrl(song.mv || '', allowFileUrl);
            song.musicFile = sanitizeAssetUrl(song.musicFile || '', allowFileUrl);
            song.coverImage = sanitizeAssetUrl(song.coverImage || '', allowFileUrl);
            if (song.subtitle && typeof song.subtitle === 'object') {
                const normalizedSubs = {};
                for (const [lang, subPath] of Object.entries(song.subtitle)) {
                    normalizedSubs[lang] = sanitizeAssetUrl(subPath || '', allowFileUrl);
                }
                song.subtitle = normalizedSubs;
            }
            return song;
        });
}

async function deduplicateIdbAgainstDiskInFileMode() {
    if (isHttpOrigin()) return;
    if ((diskCustomBgs.length === 0 || idbCustomBgs.length === 0) && (diskCustomSongs.length === 0 || idbCustomSongs.length === 0)) {
        return;
    }

    let cleanedAnyBg = false;
    let cleanedAnySong = false;
    let presetsChanged = false;
    const bgKeyMap = new Map();
    const songKeyMap = new Map();

    // 1. Hardened BG deduplication (exact SHA-256 + byte size match)
    if (diskCustomBgs.length > 0 && idbCustomBgs.length > 0) {
        const diskBgByHash = new Map();
        for (const db of diskCustomBgs) {
            if (!db) continue;
            let sha = db.fileSha256 || '';
            let sz = Number(db.fileSize) || 0;
            if ((!sha || !sz) && db.bg) {
                const h = await fetchUrlSha256AndSize(db.bg);
                if (h) { sha = h.sha256; sz = h.size; db.fileSha256 = sha; db.fileSize = sz; }
            }
            if (!sha || !sz) continue;
            const sig = `${sha}:${sz}`;
            if (!diskBgByHash.has(sig)) diskBgByHash.set(sig, db);
        }
        if (diskBgByHash.size > 0) {
            const rawIdbBgs = await idbGetAll('custom_bgs').catch(() => []);
            const idbBgRecMap = new Map((rawIdbBgs || []).filter((r) => r && r.id).map((r) => [r.id, r]));
            const dupesToDelete = [];
            for (const ib of [...idbCustomBgs]) {
                let sha = ib.fileSha256 || '';
                let sz = Number(ib.fileSize) || 0;
                if ((!sha || !sz) && idbBgRecMap.has(ib.idbId)) {
                    const rec = idbBgRecMap.get(ib.idbId);
                    if (rec && rec.blob instanceof Blob) {
                        sha = await computeBlobSha256(rec.blob);
                        sz = rec.blob.size;
                    }
                }
                if (!sha || !sz) continue;
                const match = diskBgByHash.get(`${sha}:${sz}`);
                if (!match) continue;
                const oldKey = getBgBinKey(ib);
                const newKey = getBgBinKey(match);
                if (oldKey && newKey && oldKey !== newKey) {
                    bgKeyMap.set(oldKey, newKey);
                }
                dupesToDelete.push(ib);
            }
            if (dupesToDelete.length > 0) {
                const activeBgKeyNow = availableBackgrounds[currentImageIndex] ? getBgBinKey(availableBackgrounds[currentImageIndex]) : '';
                const chosenBgKeyNow = availableBackgrounds[userChosenBgIndex] ? getBgBinKey(availableBackgrounds[userChosenBgIndex]) : '';
                if (activeBgKeyNow && bgKeyMap.has(activeBgKeyNow)) pendingCurrentBgKey = bgKeyMap.get(activeBgKeyNow);
                if (chosenBgKeyNow && bgKeyMap.has(chosenBgKeyNow)) pendingUserChosenBgKey = bgKeyMap.get(chosenBgKeyNow);
                for (const [oldK, newK] of bgKeyMap.entries()) {
                    if (deletedBgUrls.has(oldK)) { deletedBgUrls.delete(oldK); deletedBgUrls.add(newK); }
                    if (permanentlyDeletedBgUrls.has(oldK)) { permanentlyDeletedBgUrls.delete(oldK); permanentlyDeletedBgUrls.add(newK); }
                    if (pendingCurrentBgKey === oldK) pendingCurrentBgKey = newK;
                    if (pendingUserChosenBgKey === oldK) pendingUserChosenBgKey = newK;
                    if (Array.isArray(pendingBgOrderUrls)) {
                        pendingBgOrderUrls = pendingBgOrderUrls.map((u) => (u === oldK ? newK : u));
                    }
                    for (const s of [...idbCustomSongs, ...playlist]) {
                        if (s && s.defaultBgKey === oldK) s.defaultBgKey = newK;
                    }
                }
                try {
                    const rawIdbSongsForBg = await idbGetAll('custom_songs').catch(() => []);
                    for (const rec of (rawIdbSongsForBg || [])) {
                        if (rec && rec.defaultBgKey && bgKeyMap.has(rec.defaultBgKey)) {
                            await idbPut('custom_songs', { ...rec, defaultBgKey: bgKeyMap.get(rec.defaultBgKey) });
                        }
                    }
                } catch {}
                if (Array.isArray(userPresets) && bgKeyMap.size > 0) {
                    userPresets = userPresets.map((p) => {
                        if (!p || !p.state) return p;
                        presetsChanged = true;
                        return { ...p, state: remapTransferStateKeys(p.state, new Map(), bgKeyMap) };
                    });
                }
                if (presetsChanged) saveUserPresets();
                for (const ib of dupesToDelete) {
                    const ok = await purgeIdbBgResources(ib, { skipRebuild: true });
                    if (ok) cleanedAnyBg = true;
                }
                if (cleanedAnyBg) rebuildAvailableBackgrounds();
                const prevInit = isAppInitialized;
                isAppInitialized = true;
                saveState();
                isAppInitialized = prevInit;
            }
        }
    }

    // 2. Hardened Song deduplication (exact audio SHA-256 + byte size + normalized title/artist + cover/MV/subtitle parity)
    if (diskCustomSongs.length > 0 && idbCustomSongs.length > 0) {
        const normTxt = (v) => String(v || '').trim().toLowerCase();
        const diskSongsByAudioSig = new Map();
        for (const ds of diskCustomSongs) {
            if (!ds) continue;
            let dSha = ds.audioSha256 || '';
            let dSz = Number(ds.audioSize) || 0;
            if ((!dSha || !dSz) && ds.musicFile) {
                const h = await fetchUrlSha256AndSize(ds.musicFile);
                if (h) { dSha = h.sha256; dSz = h.size; ds.audioSha256 = dSha; ds.audioSize = dSz; }
            }
            if (!dSha || !dSz) continue;
            const sig = `${dSha}:${dSz}`;
            if (!diskSongsByAudioSig.has(sig)) diskSongsByAudioSig.set(sig, []);
            diskSongsByAudioSig.get(sig).push(ds);
        }
        if (diskSongsByAudioSig.size > 0) {
            const rawIdbSongs = await idbGetAll('custom_songs').catch(() => []);
            const idbSongRecMap = new Map((rawIdbSongs || []).filter((r) => r && r.id).map((r) => [r.id, r]));
            const diskSongSizes = new Set(diskCustomSongs.map((ds) => Number(ds?.audioSize) || 0).filter((sz) => sz > 0));
            const diskSongTitles = new Set(diskCustomSongs.map((ds) => normTxt(ds?.title)).filter(Boolean));
            const songsToDelete = [];
            for (const isong of [...idbCustomSongs]) {
                try {
                    const rec = idbSongRecMap.get(isong.idbId);
                    let aSha = isong.audioSha256 || '';
                    let aSz = Number(isong.audioSize) || (rec?.audioBlob instanceof Blob ? rec.audioBlob.size : 0);
                    if (aSz > 0 && !diskSongSizes.has(aSz)) continue;
                    if (!diskSongTitles.has(normTxt(isong.title))) continue;
                    if ((!aSha || !aSz) && rec && rec.audioBlob instanceof Blob) {
                        aSha = await computeBlobSha256(rec.audioBlob);
                        aSz = rec.audioBlob.size;
                    }
                    if (!aSha || !aSz) continue;
                    const candidates = diskSongsByAudioSig.get(`${aSha}:${aSz}`);
                    if (!candidates || candidates.length === 0) continue;

                    let matchedDisk = null;
                    for (const ds of candidates) {
                        if (normTxt(ds.title) !== normTxt(isong.title) || normTxt(ds.artist) !== normTxt(isong.artist)) continue;

                        const hasIdbCover = Boolean((rec && rec.coverBlob instanceof Blob) || isong.coverImage);
                        if (hasIdbCover) {
                            if (!ds.coverImage) continue;
                            let idbCoverSha = isong.coverSha256 || '';
                            if (!idbCoverSha && rec && rec.coverBlob instanceof Blob) {
                                idbCoverSha = await computeBlobSha256(rec.coverBlob);
                            }
                            if (idbCoverSha && ds.coverSha256 && idbCoverSha !== ds.coverSha256) continue;
                        }

                        const idbMvAsAudio = Boolean(rec && rec.mvAsAudio);
                        const hasSeparateIdbMv = Boolean(!idbMvAsAudio && ((rec && rec.mvBlob instanceof Blob) || isong.mv));
                        if (hasSeparateIdbMv) {
                            if (!ds.mv || ds.mvAsAudio) continue;
                            let idbMvSha = isong.mvSha256 || '';
                            if (!idbMvSha && rec && rec.mvBlob instanceof Blob) {
                                idbMvSha = await computeBlobSha256(rec.mvBlob);
                            }
                            if (idbMvSha && ds.mvSha256 && idbMvSha !== ds.mvSha256) continue;
                        }

                        let subMismatch = false;
                        const srtMap = (rec && rec.srtMap && typeof rec.srtMap === 'object') ? rec.srtMap : (isong._idbSrtMap || null);
                        if (srtMap) {
                            for (const lang of SUB_LANGS) {
                                const idbTxt = typeof srtMap[lang] === 'string' ? srtMap[lang].trim() : '';
                                if (!idbTxt) continue;
                                const diskSubUrl = ds.subtitle && ds.subtitle[lang];
                                if (!diskSubUrl) { subMismatch = true; break; }
                                const diskTxt = await fetchLocalCustomText(diskSubUrl);
                                if (diskTxt && diskTxt.trim() !== idbTxt) { subMismatch = true; break; }
                            }
                        }
                        if (subMismatch) continue;

                        matchedDisk = ds;
                        break;
                    }
                    if (!matchedDisk) continue;

                    const oldKey = getSongKey(isong);
                    const newKey = getSongKey(matchedDisk);
                    if (oldKey && newKey && oldKey !== newKey) {
                        songKeyMap.set(oldKey, newKey);
                    }
                    songsToDelete.push(isong);
                } catch (songErr) {
                    console.warn('IDB song dedup item skipped:', songErr);
                }
            }
            if (songsToDelete.length > 0) {
                for (const [oldK, newK] of songKeyMap.entries()) {
                    if (deletedSongKeys.has(oldK)) { deletedSongKeys.delete(oldK); deletedSongKeys.add(newK); }
                    if (permanentlyDeletedSongKeys.has(oldK)) { permanentlyDeletedSongKeys.delete(oldK); permanentlyDeletedSongKeys.add(newK); }
                    for (const pl of userPlaylists) {
                        if (Array.isArray(pl.order)) {
                            const seen = new Set();
                            pl.order = pl.order.map((k) => (k === oldK ? newK : k)).filter((k) => {
                                if (seen.has(k)) return false;
                                seen.add(k);
                                return true;
                            });
                        }
                        if (pl.prefs && typeof pl.prefs === 'object' && Object.prototype.hasOwnProperty.call(pl.prefs, oldK)) {
                            if (!Object.prototype.hasOwnProperty.call(pl.prefs, newK)) pl.prefs[newK] = pl.prefs[oldK];
                            delete pl.prefs[oldK];
                        }
                        if (pl.currentSongKey === oldK) pl.currentSongKey = newKey;
                    }
                }
                if (Array.isArray(userPresets) && songKeyMap.size > 0) {
                    let pDirty = false;
                    userPresets = userPresets.map((p) => {
                        if (!p || !p.state) return p;
                        pDirty = true;
                        return { ...p, state: remapTransferStateKeys(p.state, songKeyMap, new Map()) };
                    });
                    if (pDirty) saveUserPresets();
                }
                const deleteIdbIds = new Set(songsToDelete.map((s) => s.idbId));
                idbCustomSongs = idbCustomSongs.filter((s) => !deleteIdbIds.has(s.idbId));
                allMasterSongs = [...builtinMasterSongs, ...diskCustomSongs, ...weDirMvSongs, ...idbCustomSongs];
                rebuildPlaylistFromMaster();
                const actPl = typeof getActivePlaylistObj === 'function' ? getActivePlaylistObj() : null;
                if (actPl && typeof applyPlaylistEntryToRuntime === 'function') {
                    applyPlaylistEntryToRuntime(actPl);
                }
                const prevInit = isAppInitialized;
                isAppInitialized = true;
                saveUserPlaylists();
                saveState();
                isAppInitialized = prevInit;
                for (const isong of songsToDelete) {
                    const ok = await purgeIdbSongResources(isong);
                    if (ok) cleanedAnySong = true;
                }
            }
        }
    }
}

async function bootApp() {
    try {
        await hydrateFromDurableStore();
        const [dataRes] = await Promise.all([
            fetch('data.json').catch(() => null),
            initBackgrounds(),
            loadPresetsData(),
            hydrateCustomMediaFromDisk({ deferRebuild: true }),
            hydrateCustomMediaFromIdb({ deferRebuild: true })
        ]);
        bgOrder = [];
        rebuildAvailableBackgrounds();
        let rawSongs = [];
        if (dataRes && dataRes.ok) {
            try {
                rawSongs = await dataRes.json();
            } catch (jsonErr) {
                console.warn('Failed to parse data.json:', jsonErr);
            }
        }

        rawBuiltinMasterSongs = normalizeDataJsonSongs(rawSongs, false);
        builtinMasterSongs = rawBuiltinMasterSongs.map((s) => (s ? { ...s, builtinOrigKey: s.musicFile } : s));
        allMasterSongs = [...builtinMasterSongs, ...diskCustomSongs, ...weDirMvSongs, ...idbCustomSongs];
        playlist = allMasterSongs.map((s) => ({ ...s }));
        basePlaylistOrder = playlist.map((s) => getSongKey(s));

        if (pendingWeProps && pendingWeProps.ui_language !== undefined) {
            const rawEarlyLang = getWePropertyValue(pendingWeProps.ui_language);
            if (typeof rawEarlyLang === 'string') {
                const normEarlyLang = rawEarlyLang.trim().toLowerCase();
                if (UI_LANGS.includes(normEarlyLang)) uiLanguage = normEarlyLang;
            }
        }

        while (pendingWeDirEvents.length > 0 && typeof handleWeDirectoryFiles === 'function') {
            const queued = pendingWeDirEvents;
            pendingWeDirEvents = [];
            await Promise.all(
                queued.map((ev) => handleWeDirectoryFiles(ev.type, ev.propertyName, ev.files, { initialHydrate: true }))
            );
        }

        loadState();
        await deduplicateIdbAgainstDiskInFileMode();
        populatePresetSelect();

        applyUiLanguage(uiLanguage);

        if (currentIndex >= playlist.length) currentIndex = 0;
        applySubtitleUI();
        if (playlist.length > 0) {
            await loadSong(currentIndex);
        } else {
            renderPlaylist();
        }
        isAppInitialized = true;
        window.isAppInitialized = true;
        if (!isHttpOrigin() && typeof document !== 'undefined' && document.body && !localBridgeConnected) {
            document.body.classList.add('we-no-picker-mode');
        }
        earlyVolumeBuffered = false;
        extractAudioDurations().then((updated) => {
            if (updated && typeof renderPlaylist === 'function') renderPlaylist();
        }).catch(() => {});

        if (typeof audio !== 'undefined' && audio) {
            cancelVolumeFade();
            audio.volume = isMuted ? 0 : Math.max(0, Math.min(1, currentVolume * maxVolumeScale));
        }
        if (typeof updateVolumeUI === 'function') {
            updateVolumeUI(currentVolume);
        }
        if (typeof syncWallpaperPausedState === 'function') {
            syncWallpaperPausedState();
        }

        if (pendingWeProps) {
            window.wallpaperPropertyListener.applyUserProperties(pendingWeProps);
            pendingWeProps = null;
            window.pendingWeProps = null;
        }
        while (pendingWeDirEvents.length > 0 && typeof handleWeDirectoryFiles === 'function') {
            const queued = pendingWeDirEvents;
            pendingWeDirEvents = [];
            await Promise.all(
                queued.map((ev) => handleWeDirectoryFiles(ev.type, ev.propertyName, ev.files, { initialHydrate: true }))
            );
        }
        applyPendingResume();
    } catch (err) {
        recordAppError('app.init', err);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { bootApp(); });
} else {
    bootApp();
}

/* ==========================================================================
   Filters, Background Transform & Layer Management
   ========================================================================== */
function updateFilters() {
    if (performanceMode === 'efficient') {
        // Efficient mode: zero full-screen blur/contrast/saturation shader work unless user sets bgBlur > 0
        const bgFilterStr = bgBlur > 0 ? `blur(${bgBlur}px)` : 'none';
        bgLayer1.style.filter = bgFilterStr;
        bgLayer2.style.filter = bgFilterStr;
        localVideo.style.filter = (bgBlur > 0 && videoContainer.style.display === 'block') ? `blur(${bgBlur}px)` : 'none';

        if (bgOverlayEl && !bgOverlayEl.classList.contains('glass-mode')) {
            const dimAlpha = Math.max(0.05, Math.min(0.85, 0.2 + (50 - bgBrightness) * 0.01));
            bgOverlayEl.style.background = `rgba(0, 0, 0, ${dimAlpha.toFixed(2)})`;
        }
        return;
    }

    if (bgOverlayEl && !bgOverlayEl.classList.contains('glass-mode')) {
        bgOverlayEl.style.background = '';
    }

    const isDefaultImg = bgBrightness === 50 && bgBlur === 0 && bgContrast === 50 && bgSaturation === 50;
    const imgFilter = isDefaultImg
        ? 'none'
        : `brightness(${bgBrightness * 2}%) blur(${bgBlur}px) contrast(${bgContrast * 2}%) saturate(${bgSaturation * 2}%)`;

    const mvFullActive = bgMode === 'song_mv_full' && videoContainer.style.display === 'block';
    const finalFilter = mvFullActive ? 'none' : imgFilter;
    bgLayer1.style.filter = finalFilter;
    bgLayer2.style.filter = finalFilter;

    if (videoContainer.style.display === 'block') {
        const vBr = 50 + (bgBrightness - 50) * 0.6;
        const vCon = 50 + (bgContrast - 50) * 0.6;
        const vSat = 50 + (bgSaturation - 50) * 0.6;
        const isDefaultVid = vBr === 50 && bgBlur === 0 && vCon === 50 && vSat === 50;
        localVideo.style.filter = isDefaultVid
            ? 'none'
            : `brightness(${vBr * 2}%) blur(${bgBlur}px) contrast(${vCon * 2}%) saturate(${vSat * 2}%)`;
    } else {
        localVideo.style.filter = 'none';
    }
}

function applyBgTransform() {
    const scale = bgSizeValue / 100;
    const xShift = (50 - bgXOffset) * (scale - 1) + currentBgAnimX;
    const yShift = (50 - bgYOffset) * (scale - 1) + currentBgAnimY;
    const transformStr = `translate(calc(-50% + ${xShift}vw), calc(-50% + ${yShift}vh))`;
    if (bgContainer) {
        bgContainer.style.transform = transformStr;
    } else {
        bgLayer1.style.transform = transformStr;
        bgLayer2.style.transform = transformStr;
    }
    if (bgMode === 'song_mv_full' || bgMode === 'song_mv') {
        videoContainer.style.transform = transformStr;
    }
}

function applyBgPosition() {
    if (bgContainer) {
        bgContainer.style.width = `${bgSizeValue}vw`;
        bgContainer.style.height = `${bgSizeValue}vh`;
    }
    [bgLayer1, bgLayer2].forEach((layer) => {
        if (!bgContainer) {
            layer.style.width = `${bgSizeValue}vw`;
            layer.style.height = `${bgSizeValue}vh`;
        }
        layer.style.backgroundPosition = `${bgXOffset}% ${bgYOffset}%`;
    });
    if (bgMode === 'song_mv_full' || bgMode === 'song_mv') {
        videoContainer.style.width = `${bgSizeValue}vw`;
        videoContainer.style.height = `${bgSizeValue}vh`;
        localVideo.style.transform = 'none';
        localVideo.style.objectPosition = `${bgXOffset}% ${bgYOffset}%`;
    } else if (bgMode === 'song_mv_small') {
        localVideo.style.transform = 'none';
        localVideo.style.objectPosition = 'center';
    }
    applyBgTransform();
}

function setBgImage(imageUrl) {
    const cssUrl = sanitizeCssUrlValue(imageUrl);
    const bgColor = (cssUrl === 'none' || getEffectiveImageIndex() === 0) ? '#000' : 'transparent';
    const seq = ++bgLoadSeq;

    const currentActiveEl = activeLayer === 1 ? bgLayer1 : bgLayer2;
    if (
        currentActiveEl.classList.contains('active') &&
        currentActiveEl.dataset.bgCssUrl === cssUrl &&
        currentActiveEl.dataset.bgColor === bgColor
    ) {
        updateFilters();
        applyBgPosition();
        return;
    }

    const commitLayer = () => {
        if (seq !== bgLoadSeq) return;
        if (bgMode === 'song_mv_full' && videoContainer && videoContainer.style.display === 'block') return;

        if (typeof cleanupBgUnderlayListener === 'function') {
            cleanupBgUnderlayListener();
            cleanupBgUnderlayListener = null;
        }
        if (bgUnderlayTimer) {
            clearTimeout(bgUnderlayTimer);
            bgUnderlayTimer = null;
        }

        const [oldLayer, newLayer] = activeLayer === 1 ? [bgLayer1, bgLayer2] : [bgLayer2, bgLayer1];
        const hadActiveOld = oldLayer.classList.contains('active');

        Object.assign(newLayer.style, {
            backgroundImage: cssUrl,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            backgroundColor: bgColor,
            backgroundRepeat: 'no-repeat'
        });
        newLayer.dataset.bgCssUrl = cssUrl;
        newLayer.dataset.bgColor = bgColor;

        newLayer.classList.remove('active', 'underlay');
        newLayer.style.setProperty('transition', 'none', 'important');
        newLayer.style.opacity = '0';
        void newLayer.offsetWidth;
        newLayer.style.removeProperty('transition');
        newLayer.style.removeProperty('opacity');

        if (hadActiveOld) {
            oldLayer.classList.add('underlay');
        } else {
            oldLayer.classList.remove('underlay');
        }
        oldLayer.classList.remove('active');
        newLayer.classList.add('active');
        activeLayer = activeLayer === 1 ? 2 : 1;

        if (hadActiveOld) {
            const onEnd = (e) => {
                if (e.target === newLayer && e.propertyName === 'opacity') {
                    cleanup();
                    oldLayer.classList.remove('underlay');
                }
            };
            const cleanup = () => {
                newLayer.removeEventListener('transitionend', onEnd);
                if (bgUnderlayTimer) {
                    clearTimeout(bgUnderlayTimer);
                    bgUnderlayTimer = null;
                }
                if (cleanupBgUnderlayListener === cleanup) {
                    cleanupBgUnderlayListener = null;
                }
            };
            cleanupBgUnderlayListener = cleanup;
            newLayer.addEventListener('transitionend', onEnd);
            bgUnderlayTimer = setTimeout(() => {
                cleanup();
                oldLayer.classList.remove('underlay');
            }, performanceMode === 'efficient' ? 350 : 1550);
        }

        updateFilters();
        applyBgPosition();
    };

    if (!imageUrl || cssUrl === 'none') {
        commitLayer();
        return;
    }

    const img = new Image();
    let committed = false;
    const finalize = () => {
        if (committed) return;
        committed = true;
        commitLayer();
    };
    img.onload = () => {
        if (seq !== bgLoadSeq) return;
        if (typeof img.decode === 'function') {
            img.decode().then(finalize, finalize);
        } else {
            finalize();
        }
    };
    img.onerror = finalize;
    img.src = encodeRelativeAssetUrl(imageUrl);
    if (img.complete && img.naturalWidth > 0) {
        finalize();
    }
}

function applyBackground() {
    clearPendingMvLoad();
    const song = playlist[currentIndex];
    const effectiveMv = (typeof getEffectiveMvUrl === 'function') ? getEffectiveMvUrl(song) : ((song && song.mv) || '');
    const hasMv = isVideoMode() && Boolean(effectiveMv) && effectiveMv !== failedMvSrc;

    if (hasMv) {
        const mvReady = currentMvSrc === effectiveMv && !localVideo.error && localVideo.readyState >= 2;
        if (mvReady) {
            videoContainer.style.display = 'block';
            videoContainer.className = bgMode === 'song_mv_small' ? 'mv-small' : 'mv-full';
            if (bgMode === 'song_mv_small') {
                setBgImage(getCurrentImageUrl());
                if (bgOverlayEl) bgOverlayEl.classList.add('glass-mode');
            } else {
                bgLoadSeq++;
                if (typeof cleanupBgUnderlayListener === 'function') cleanupBgUnderlayListener();
                bgLayer1.classList.remove('active', 'underlay');
                bgLayer2.classList.remove('active', 'underlay');
                if (bgOverlayEl) bgOverlayEl.classList.remove('glass-mode');
            }
            localVideo.defaultPlaybackRate = playbackRate;
            localVideo.playbackRate = playbackRate;
            syncVideoTime(audio.currentTime);
            updateFilters();
            syncMvSize();
        } else {
            // Keep existing image background visible while MV loads; show videoContainer only onloadeddata
            if (videoContainer) videoContainer.style.display = 'none';
            localVideo.pause();
            localVideo.style.opacity = '0';
            if (bgMode === 'song_mv_small' || (!bgLayer1.classList.contains('active') && !bgLayer2.classList.contains('active'))) {
                setBgImage(getCurrentImageUrl());
            }
            const seq = mvLoadSeq;
            const targetSongKey = getSongKey(song);
            const targetMv = effectiveMv;
            mvLoadTimer = setTimeout(() => {
                mvLoadTimer = null;
                if (seq !== mvLoadSeq) return;
                const activeSong = playlist[currentIndex];
                const curEffectiveMv = (typeof getEffectiveMvUrl === 'function') ? getEffectiveMvUrl(activeSong) : ((activeSong && activeSong.mv) || '');
                if (!isVideoMode() || !activeSong || getSongKey(activeSong) !== targetSongKey || curEffectiveMv !== targetMv) return;

                let settled = false;
                let watchdog = null;
                const cleanupLoad = () => {
                    if (watchdog) {
                        clearTimeout(watchdog);
                        watchdog = null;
                    }
                    localVideo.onloadeddata = null;
                    localVideo.onerror = null;
                    mvLoadAbort = null;
                };
                const failMv = () => {
                    if (settled || seq !== mvLoadSeq) return;
                    settled = true;
                    cleanupLoad();
                    failedMvSrc = targetMv;
                    localVideo.pause();
                    localVideo.removeAttribute('src');
                    localVideo.load();
                    currentMvSrc = '';
                    applyBackground();
                };
                mvLoadAbort = () => {
                    settled = true;
                    if (watchdog) {
                        clearTimeout(watchdog);
                        watchdog = null;
                    }
                };
                watchdog = setTimeout(failMv, 5000);

                localVideo.onerror = failMv;
                localVideo.onloadeddata = () => {
                    if (settled || seq !== mvLoadSeq) return;
                    const loadedSong = playlist[currentIndex];
                    const loadedMv = (typeof getEffectiveMvUrl === 'function') ? getEffectiveMvUrl(loadedSong) : ((loadedSong && loadedSong.mv) || '');
                    if (!isVideoMode() || !loadedSong || getSongKey(loadedSong) !== targetSongKey || loadedMv !== targetMv) {
                        cleanupLoad();
                        return;
                    }
                    settled = true;
                    cleanupLoad();
                    currentMvSrc = targetMv;
                    videoContainer.style.display = 'block';
                    videoContainer.className = bgMode === 'song_mv_small' ? 'mv-small' : 'mv-full';
                    if (bgMode === 'song_mv_small') {
                        setBgImage(getCurrentImageUrl());
                        if (bgOverlayEl) bgOverlayEl.classList.add('glass-mode');
                    } else {
                        bgLoadSeq++;
                        if (typeof cleanupBgUnderlayListener === 'function') cleanupBgUnderlayListener();
                        bgLayer1.classList.remove('active', 'underlay');
                        bgLayer2.classList.remove('active', 'underlay');
                        if (bgOverlayEl) bgOverlayEl.classList.remove('glass-mode');
                    }
                    localVideo.defaultPlaybackRate = playbackRate;
                    localVideo.playbackRate = playbackRate;
                    syncVideoTime(audio.currentTime);
                    updateFilters();
                    syncMvSize();
                    syncClockSoloState();
                    refreshBgSlideshow();
                };
                currentMvSrc = '';
                localVideo.src = encodeRelativeAssetUrl(targetMv);
                localVideo.load();
            }, 50);
        }
    } else {
        videoContainer.style.display = 'none';
        localVideo.pause();
        localVideo.style.opacity = '0';
        if (currentMvSrc || localVideo.hasAttribute('src')) {
            localVideo.removeAttribute('src');
            localVideo.load();
            currentMvSrc = '';
        }
        setBgImage(getCurrentImageUrl());
        if (bgOverlayEl) bgOverlayEl.classList.remove('glass-mode');
        updateFilters();
        syncMvSize();
    }
    syncClockSoloState();
    refreshBgSlideshow();
}

/* ==========================================================================
   Shared Hold-and-Move Reordering & Background Order Management
   ========================================================================== */
function normalizeBgOrder() {
    const validSet = new Set();
    const next = [];
    for (const idx of bgOrder) {
        if (Number.isInteger(idx) && idx >= 1 && idx <= maxImageCount && !validSet.has(idx)) {
            validSet.add(idx);
            next.push(idx);
        }
    }
    for (let i = 1; i <= maxImageCount; i++) {
        if (!validSet.has(i)) next.push(i);
    }
    bgOrder = next;
}

function resetBgOrder() {
    bgOrder = [];
    for (let i = 1; i <= maxImageCount; i++) bgOrder.push(i);
}

function getOrderedBgSlots() {
    return getVisibleBgOrder();
}

function getBgOrderUrls() {
    normalizeBgOrder();
    return bgOrder.map((idx) => getBgBinKey(availableBackgrounds[idx])).filter(Boolean);
}

function applyBgOrderUrls(urls) {
    if (!Array.isArray(urls) || maxImageCount <= 0) {
        normalizeBgOrder();
        return;
    }
    const urlToIdx = new Map();
    for (let i = 1; i <= maxImageCount; i++) {
        const b = availableBackgrounds[i];
        const binKey = getBgBinKey(b);
        if (binKey) urlToIdx.set(binKey, i);
        if (b?.bg) urlToIdx.set(b.bg, i);
    }
    const next = [];
    const seen = new Set();
    for (const u of urls) {
        const idx = urlToIdx.get(normalizeLegacyBgUrl(u));
        if (idx && !seen.has(idx)) {
            seen.add(idx);
            next.push(idx);
        }
    }
    bgOrder = next;
    normalizeBgOrder();
}

function moveBgOrderIndex(fromCanonicalIdx, toCanonicalIdx) {
    normalizeBgOrder();
    const fromOrd = bgOrder.indexOf(fromCanonicalIdx);
    const toOrd = bgOrder.indexOf(toCanonicalIdx);
    if (fromOrd === -1 || toOrd === -1 || fromOrd === toOrd) return false;
    const [moved] = bgOrder.splice(fromOrd, 1);
    bgOrder.splice(toOrd, 0, moved);
    pendingBgOrderUrls = null;
    return true;
}

/**
 * Attaches pointer press-and-hold drag reordering to dynamic lists or grids.
 * Short clicks (< holdMs and < 8px) remain untouched; held drags survive DOM rebuilds via key lookup.
 */
function attachHoldReorder({
    container,
    itemSelector,
    ignoreSelector = '',
    holdMs = 180,
    canDragItem = () => true,
    onSwap,
    onEdgeScroll,
    onCommit
}) {
    if (!container) return;
    let state = null;
    let suppressClickUntil = 0;
    let deferredResetTimer = null;

    const clearDeferredReset = () => {
        if (deferredResetTimer !== null) {
            clearTimeout(deferredResetTimer);
            deferredResetTimer = null;
        }
    };

    const isSettingsContainer = () => (
        typeof isInteractingWithSettings !== 'undefined' &&
        Boolean(settingsWidget?.contains(container))
    );

    const getKeyAttr = (el) => el?.dataset?.reorderKey || '';

    const applyHoldClass = () => {
        if (!state || !state.armed) return;
        for (const el of container.querySelectorAll(itemSelector)) {
            el.classList.toggle('drag-holding', getKeyAttr(el) === state.activeKey);
        }
    };

    const cleanup = (commit, reason = '', releaseEvent = null) => {
        clearDeferredReset();
        if (!state) return;
        const wasArmed = state.armed;
        const moved = state.didMove;
        const pid = state.pointerId;
        const hadCapture = state.hasCapture;
        const startItem = state.startItem;
        clearTimeout(state.holdTimer);
        state = null;
        if (hadCapture) {
            try {
                if (typeof container.releasePointerCapture === 'function' && (!container.hasPointerCapture || container.hasPointerCapture(pid))) {
                    container.releasePointerCapture(pid);
                }
            } catch {}
        }
        document.body.classList.remove('is-reordering');
        for (const el of container.querySelectorAll(`${itemSelector}.drag-holding`)) {
            el.classList.remove('drag-holding');
        }
        if (wasArmed) {
            suppressClickUntil = performance.now() + 260;
            if (moved && commit && onCommit) onCommit();
        }
        const releaseTarget = releaseEvent?.target;
        let releaseInsideSettings = Boolean(
            releaseTarget instanceof Node &&
            settingsWidget?.contains(releaseTarget)
        );
        if (hadCapture && releaseEvent && typeof releaseEvent.clientX === 'number' && settingsWidget) {
            const sr = settingsWidget.getBoundingClientRect();
            releaseInsideSettings = (
                releaseEvent.clientX >= sr.left &&
                releaseEvent.clientX <= sr.right &&
                releaseEvent.clientY >= sr.top &&
                releaseEvent.clientY <= sr.bottom
            );
        }
        const mayClickBubbleOutside = Boolean(
            commit &&
            wasArmed &&
            !releaseInsideSettings
        );
        if (isSettingsContainer()) {
            if (mayClickBubbleOutside) {
                deferredResetTimer = setTimeout(() => {
                    deferredResetTimer = null;
                    if (!state && isSettingsContainer()) {
                        isInteractingWithSettings = false;
                    }
                }, 0);
            } else if (reason !== 'pointerdown' && (wasArmed || (!commit && reason !== 'move'))) {
                isInteractingWithSettings = false;
            }
        }
    };

    container.addEventListener('click', (e) => {
        if (performance.now() < suppressClickUntil) {
            e.preventDefault();
            e.stopPropagation();
            clearDeferredReset();
            if (isSettingsContainer()) {
                isInteractingWithSettings = false;
            }
        }
    }, true);

    window.addEventListener('pointerdown', clearDeferredReset, true);
    window.addEventListener('mousedown', clearDeferredReset, true);

    container.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (ignoreSelector && e.target.closest(ignoreSelector)) return;
        const item = e.target.closest(itemSelector);
        if (!item || !container.contains(item) || !canDragItem(item)) return;
        const activeKey = getKeyAttr(item);
        if (!activeKey) return;

        cleanup(false, 'pointerdown');
        const st = {
            pointerId: e.pointerId,
            activeKey,
            startItem: item,
            startX: e.clientX,
            startY: e.clientY,
            armed: false,
            didMove: false,
            hasCapture: false,
            lastEdgeScrollAt: 0,
            holdTimer: null
        };
        st.holdTimer = setTimeout(() => {
            if (state !== st) return;
            st.armed = true;
            try {
                if (typeof container.setPointerCapture === 'function') {
                    container.setPointerCapture(st.pointerId);
                    st.hasCapture = true;
                }
            } catch {}
            document.body.classList.add('is-reordering');
            applyHoldClass();
        }, holdMs);
        state = st;
    });

    window.addEventListener('pointermove', (e) => {
        if (!state || e.pointerId !== state.pointerId) return;
        if (!state.armed) {
            if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) > 12) {
                cleanup(false, 'move');
            }
            return;
        }

        const rect = container.getBoundingClientRect();
        const now = performance.now();
        if (onEdgeScroll && now - state.lastEdgeScrollAt >= 420) {
            if (e.clientY <= rect.top + 14) {
                state.lastEdgeScrollAt = now;
                if (onEdgeScroll(-1, state.activeKey)) {
                    state.didMove = true;
                    applyHoldClass();
                }
            } else if (e.clientY >= rect.bottom - 14) {
                state.lastEdgeScrollAt = now;
                if (onEdgeScroll(1, state.activeKey)) {
                    state.didMove = true;
                    applyHoldClass();
                }
            }
        }

        const under = document.elementFromPoint(e.clientX, e.clientY);
        const overItem = under ? under.closest(itemSelector) : null;
        if (!overItem || !container.contains(overItem) || !canDragItem(overItem)) return;
        const overKey = getKeyAttr(overItem);
        if (!overKey || overKey === state.activeKey) return;

        if (onSwap && onSwap(state.activeKey, overKey)) {
            state.didMove = true;
            applyHoldClass();
        }
    });

    window.addEventListener('pointerup', (e) => {
        if (state && e.pointerId === state.pointerId) cleanup(true, 'pointerup', e);
    });
    window.addEventListener('pointercancel', (e) => {
        if (state && e.pointerId === state.pointerId) cleanup(false, 'pointercancel');
    });
    window.addEventListener('blur', () => {
        if (state) cleanup(false, 'blur');
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && state) cleanup(false, 'visibilitychange');
    });
    window.addEventListener('contextmenu', (e) => {
        if (!state) return;
        if (state.armed) e.preventDefault();
        cleanup(false, 'contextmenu');
    });
}

/* ==========================================================================
   Background Selector Grid
   ========================================================================== */
function removeBgAtCanonicalIndex(canonicalIdx) {
    if (canonicalIdx < 1) return;
    const visible = getVisibleBgOrder();
    if (visible.length <= 1) return;
    const bgObj = availableBackgrounds[canonicalIdx];
    const binKey = getBgBinKey(bgObj);
    if (!binKey) return;
    const visibleBefore = getVisibleBgOrder();
    deletedBgUrls.add(binKey);

    const remaining = getVisibleBgOrder();
    const fallbackIdx = remaining.length > 0 ? remaining[0] : 1;
    const song = playlist[currentIndex];
    pendingCurrentBgKey = '';
    pendingUserChosenBgKey = '';
    if (!isBgSlideshowActive() && chkUseDefaultBg?.checked && song && getSongDefaultBgIndex(song) === canonicalIdx) {
        chkUseDefaultBg.checked = false;
        userChosenBgIndex = fallbackIdx;
        currentImageIndex = fallbackIdx;
    } else {
        if (userChosenBgIndex === canonicalIdx) {
            userChosenBgIndex = fallbackIdx;
        }
        if (currentImageIndex === canonicalIdx) {
            const oldPos = visibleBefore.indexOf(canonicalIdx);
            currentImageIndex = (remaining.length > 0 && oldPos >= 0) ? remaining[oldPos % remaining.length] : fallbackIdx;
        }
    }

    renderBgGrid();
    applyBackground();
    refreshBgSlideshow(true);
    updateRestoreButtonsUI();
    saveState();
}

function restoreDeletedBgs() {
    deletedBgUrls.clear();
    normalizeBgOrder();
    renderBgGrid();
    applyBackground();
    refreshBgSlideshow(true);
    updateRestoreButtonsUI();
    saveState();
}

bgRestoreBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openRestoreModal('bgs');
});

function getBgGridMaxOffset(totalCount = getOrderedBgSlots().length) {
    const rawMax = Math.max(0, totalCount - 8);
    return rawMax + (rawMax % 2);
}

function renderBgGrid() {
    if (!bgGrid) return;
    bgGrid.innerHTML = '';
    const orderedSlots = getOrderedBgSlots();
    const totalCount = orderedSlots.length;
    const maxOffset = getBgGridMaxOffset(totalCount);
    if (bgGridOffset < 0) bgGridOffset = 0;
    else if (bgGridOffset > maxOffset) bgGridOffset = maxOffset;
    const startIdx = bgGridOffset;
    const endIdx = Math.min(startIdx + 8, totalCount);
    const activeBgIdx = getEffectiveImageIndex();
    const visibleBgCount = totalCount;

    for (let v = startIdx; v < endIdx; v++) {
        const canonicalIdx = orderedSlots[v];
        const item = document.createElement('div');
        item.className = 'bg-grid-item';
        item.setAttribute('role', 'button');
        item.tabIndex = 0;
        item.setAttribute('aria-label', `Background ${canonicalIdx}`);
        item.setAttribute('aria-pressed', String(canonicalIdx === activeBgIdx));
        item.dataset.reorderKey = `bg-${canonicalIdx}`;
        item.dataset.bgIndex = String(canonicalIdx);
        const bgObj = availableBackgrounds[canonicalIdx];
        if (bgObj) {
            const sp = bgObj.sprite;
            if (sp && sp.url && sp.cols >= 1 && sp.rows >= 1) {
                const posX = sp.cols > 1 ? (sp.col / (sp.cols - 1)) * 100 : 0;
                const posY = sp.rows > 1 ? (sp.row / (sp.rows - 1)) * 100 : 0;
                item.style.backgroundImage = sanitizeCssUrlValue(sp.url);
                item.style.backgroundSize = `${sp.cols * 100}% ${sp.rows * 100}%`;
                item.style.backgroundPosition = `${posX}% ${posY}%`;
            } else {
                item.style.backgroundImage = sanitizeCssUrlValue(bgObj.thumb || bgObj.bg);
                item.style.backgroundSize = '';
                item.style.backgroundPosition = '';
            }
        }

        if (canonicalIdx === activeBgIdx) {
            item.classList.add('selected');
        }

        if (visibleBgCount > 1) {
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'bg-delete-btn';
            delBtn.title = t('removeBgTitle', 'Remove Background');
            delBtn.setAttribute('aria-label', t('removeBgTitle', 'Remove Background'));
            delBtn.innerHTML = '<i class="fas fa-times" aria-hidden="true"></i>';
            delBtn.addEventListener('click', async (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                const bgObj = availableBackgrounds[canonicalIdx];
                const targetBinKey = getBgBinKey(bgObj);
                const thumb = bgObj?.thumb || bgObj?.bg || '';
                const bgName = bgObj?.name || `${t('bgTitle', 'Background')} #${canonicalIdx}`;
                const confirmed = await showDeleteConfirm({
                    message: t('confirmDeleteBg', 'Remove this background image?'),
                    title: bgName,
                    sub: '',
                    thumb: thumb,
                    isBg: true,
                    hint: t('confirmDeleteBgHint', 'You can restore removed backgrounds anytime using the Restore BGs button in Settings.')
                });
                if (confirmed && targetBinKey) {
                    const liveIdx = availableBackgrounds.findIndex((b, idx) => idx >= 1 && getBgBinKey(b) === targetBinKey);
                    if (liveIdx >= 1) removeBgAtCanonicalIndex(liveIdx);
                }
            });
            item.appendChild(delBtn);
        }

        item.onclick = (e) => {
            if (e) e.stopPropagation();
            if (chkUseDefaultBg) chkUseDefaultBg.checked = false;
            pendingCurrentBgKey = '';
            pendingUserChosenBgKey = '';
            userChosenBgIndex = canonicalIdx;
            currentImageIndex = canonicalIdx;
            renderBgGrid();
            applyBackground();
            refreshBgSlideshow(true);
            saveState();
        };
        item.addEventListener('keydown', (e) => {
            if (e.target !== item) return;
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                item.click();
            }
        });
        bgGrid.appendChild(item);
    }

    const canUp = bgGridOffset > 0;
    const canDown = startIdx + 8 < totalCount;
    const setBtnState = (btn, enabled) => {
        if (!btn) return;
        btn.disabled = !enabled;
        btn.style.opacity = enabled ? '1' : '0.3';
        btn.style.pointerEvents = enabled ? 'auto' : 'none';
    };
    setBtnState(bgGridUpBtn, canUp);
    setBtnState(bgGridDoubleUpBtn, canUp);
    setBtnState(bgGridDownBtn, canDown);
    setBtnState(bgGridDoubleDownBtn, canDown);

    if (bgScrollThumb && bgScrollTrack) {
        if (totalCount <= 8 || maxOffset <= 0) {
            bgScrollThumb.style.height = '100%';
            bgScrollThumb.style.top = '0%';
            bgScrollTrack.style.opacity = '0.35';
            bgScrollTrack.style.pointerEvents = 'none';
        } else {
            const thumbPct = Math.max(14, (8 / totalCount) * 100);
            const thumbTopPct = (bgGridOffset / maxOffset) * (100 - thumbPct);
            bgScrollThumb.style.height = `${thumbPct.toFixed(1)}%`;
            bgScrollThumb.style.top = `${thumbTopPct.toFixed(1)}%`;
            bgScrollTrack.style.opacity = '1';
            bgScrollTrack.style.pointerEvents = 'auto';
        }
    }
    updateRestoreButtonsUI();
}

attachHoldReorder({
    container: bgGrid,
    itemSelector: '.bg-grid-item',
    ignoreSelector: '.bg-delete-btn',
    canDragItem: (item) => Number(item?.dataset?.bgIndex) > 0,
    onSwap: (activeKey, overKey) => {
        const fromIdx = Number(activeKey.replace('bg-', ''));
        const toIdx = Number(overKey.replace('bg-', ''));
        if (!moveBgOrderIndex(fromIdx, toIdx)) return false;
        renderBgGrid();
        return true;
    },
    onEdgeScroll: (dir, activeKey) => {
        const orderedSlots = getOrderedBgSlots();
        const totalCount = orderedSlots.length;
        const maxOffset = getBgGridMaxOffset(totalCount);
        const nextOffset = Math.max(0, Math.min(maxOffset, bgGridOffset + dir * 2));
        if (nextOffset === bgGridOffset) return false;
        bgGridOffset = nextOffset;
        const activeIdx = Number(activeKey.replace('bg-', ''));
        const targetVisualSlot = dir < 0 ? Math.max(0, bgGridOffset) : Math.min(totalCount - 1, bgGridOffset + 7);
        const targetCanonicalIdx = orderedSlots[targetVisualSlot];
        if (targetCanonicalIdx && targetCanonicalIdx !== activeIdx) {
            moveBgOrderIndex(activeIdx, targetCanonicalIdx);
        }
        renderBgGrid();
        return true;
    },
    onCommit: () => {
        saveState();
    }
});

bgGridUpBtn?.addEventListener('click', () => {
    if (bgGridOffset > 0) {
        bgGridOffset = Math.max(0, bgGridOffset - 2);
        renderBgGrid();
    }
});

bgGridDownBtn?.addEventListener('click', () => {
    const maxOffset = getBgGridMaxOffset();
    if (bgGridOffset < maxOffset) {
        bgGridOffset = Math.min(maxOffset, bgGridOffset + 2);
        renderBgGrid();
    }
});

bgGridDoubleUpBtn?.addEventListener('click', () => {
    if (bgGridOffset > 0) {
        bgGridOffset = Math.max(0, bgGridOffset - 8);
        renderBgGrid();
    }
});

bgGridDoubleDownBtn?.addEventListener('click', () => {
    const maxOffset = getBgGridMaxOffset();
    if (bgGridOffset < maxOffset) {
        bgGridOffset = Math.min(maxOffset, bgGridOffset + 8);
        renderBgGrid();
    }
});

let isBgScrollDragging = false;
function jumpBgScrollFromPointer(clientY) {
    const maxOffset = getBgGridMaxOffset();
    if (maxOffset <= 0 || !bgScrollTrack || !bgScrollThumb) return;
    const rect = bgScrollTrack.getBoundingClientRect();
    const thumbH = bgScrollThumb.getBoundingClientRect().height || rect.height * 0.25;
    const usable = Math.max(1, rect.height - thumbH);
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top - thumbH / 2) / usable));
    const totalRows = Math.ceil(getOrderedBgSlots().length / 2);
    const maxRowOffset = Math.max(0, totalRows - 4);
    const nextOffset = Math.min(maxOffset, Math.round(ratio * maxRowOffset) * 2);
    if (nextOffset !== bgGridOffset) {
        bgGridOffset = nextOffset;
        renderBgGrid();
    }
}
if (bgScrollTrack) {
    bgScrollTrack.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        isBgScrollDragging = true;
        bgScrollTrack.classList.add('is-dragging');
        jumpBgScrollFromPointer(e.clientY);
    });
    window.addEventListener('mousemove', (e) => {
        if (isBgScrollDragging) jumpBgScrollFromPointer(e.clientY);
    });
    const stopBgScrollDrag = () => {
        if (!isBgScrollDragging) return;
        isBgScrollDragging = false;
        bgScrollTrack.classList.remove('is-dragging');
    };
    window.addEventListener('mouseup', stopBgScrollDrag);
    window.addEventListener('blur', stopBgScrollDrag);
    window.addEventListener('contextmenu', stopBgScrollDrag);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopBgScrollDrag();
    });
}
if (bgGridWrapper) {
    bgGridWrapper.addEventListener('wheel', (e) => {
        const maxOffset = getBgGridMaxOffset();
        if (maxOffset <= 0) return;
        e.preventDefault();
        const dir = Math.sign(e.deltaY);
        if (dir === 0) return;
        const nextOffset = Math.max(0, Math.min(maxOffset, bgGridOffset + dir * 2));
        if (nextOffset !== bgGridOffset) {
            bgGridOffset = nextOffset;
            renderBgGrid();
        }
    }, { passive: false });
}

/* ==========================================================================
   Background Image Slideshow (loops through all BG images)
   ========================================================================== */
function isBgSlideshowActive() {
    return isBgSlideshow && bgMode !== 'song_mv_full' && maxImageCount > 0;
}

function canRunBgSlideshow() {
    return isBgSlideshowActive() && !isWallpaperPaused;
}

function advanceBgSlideshow() {
    bgSlideshowTimer = null;
    if (!canRunBgSlideshow()) return;
    const visibleBgOrder = getVisibleBgOrder();
    const seq = [...visibleBgOrder];
    if (seq.length === 0) return;
    const curPos = seq.indexOf(currentImageIndex);
    const nextIdx = seq[(curPos + 1) % seq.length];
    currentImageIndex = nextIdx;
    const visualPos = getOrderedBgSlots().indexOf(nextIdx);
    if (visualPos >= 0 && (bgGridOffset > visualPos || visualPos >= bgGridOffset + 8)) {
        bgGridOffset = Math.min(visualPos - (visualPos % 2), getBgGridMaxOffset());
    }
    renderBgGrid();
    applyBackground();
    saveState();
    refreshBgSlideshow();
}

function refreshBgSlideshow(restart = false) {
    if (restart && bgSlideshowTimer) {
        clearTimeout(bgSlideshowTimer);
        bgSlideshowTimer = null;
    }
    if (!canRunBgSlideshow()) {
        if (bgSlideshowTimer) {
            clearTimeout(bgSlideshowTimer);
            bgSlideshowTimer = null;
        }
        return;
    }
    if (!bgSlideshowTimer) {
        bgSlideshowTimer = setTimeout(advanceBgSlideshow, bgSlideshowSec * 1000);
    }
}

function syncBgSlideshowUI() {
    if (chkBgSlideshow) chkBgSlideshow.checked = isBgSlideshow;
    if (bgSlideshowDisplay) bgSlideshowDisplay.innerText = `${bgSlideshowSec}s`;
    if (bgSlideshowEveryRow) bgSlideshowEveryRow.style.display = isBgSlideshow ? '' : 'none';
    applyBgTransitionMode(bgSlideshowTransition);
}

chkBgSlideshow?.addEventListener('change', (e) => {
    const enabling = Boolean(e.target.checked);
    if (enabling) {
        currentImageIndex = getEffectiveImageIndex();
        if (chkUseDefaultBg && chkUseDefaultBg.checked) {
            chkUseDefaultBg.checked = false;
        }
    }
    isBgSlideshow = enabling;
    syncBgSlideshowUI();
    renderBgGrid();
    applyBackground();
    refreshBgSlideshow(true);
    saveState();
});

[[bgSlideshowDownBtn, -5], [bgSlideshowUpBtn, 5]].forEach(([btn, delta]) => {
    btn?.addEventListener('click', () => {
        bgSlideshowSec = Math.min(120, Math.max(5, bgSlideshowSec + delta));
        syncBgSlideshowUI();
        refreshBgSlideshow(true);
        saveState();
    });
});

function applyBgTransitionMode(transId) {
    bgSlideshowTransition = 'crossfade';
    if (bgContainer) {
        bgContainer.setAttribute('data-transition', 'crossfade');
    }
}

/* ==========================================================================
   Playlist & Marquee Rendering
   ========================================================================== */
function applyMarquee(el, text) {
    if (!el) return;
    el.classList.add('marquee-container');
    el.innerHTML = `<span class="marquee-content">${escapeHtml(text)}</span>`;
    const content = el.querySelector('.marquee-content');
    if (!content) return;
    requestAnimationFrame(() => {
        if (content.scrollWidth > el.clientWidth) {
            const dist = (content.scrollWidth - el.clientWidth) + window.innerHeight * 0.01;
            content.style.setProperty('--scroll-dist', `-${dist}px`);
            content.classList.add('scrolling-text');
        }
    });
}

/* ==========================================================================
   Multi-Playlist Manager & Custom Dropdown
   ========================================================================== */
function buildPlaylistRuntimeSnapshot() {
    const prefs = Object.create(null);
    const order = [];
    playlist.forEach((song) => {
        const key = getSongKey(song);
        prefs[key] = Boolean(song.selected);
        order.push(key);
    });
    const currentSongKey = playlist[currentIndex] ? getSongKey(playlist[currentIndex]) : null;
    return { order, prefs, currentSongKey };
}

function getActivePlaylistObj() {
    if (!userPlaylists.length) return null;
    return userPlaylists.find((pl) => pl.id === activePlaylistId) || userPlaylists[0];
}

function syncActivePlaylistFromRuntime() {
    if (!userPlaylists.length) return;
    const active = getActivePlaylistObj();
    if (!active) return;
    const snap = buildPlaylistRuntimeSnapshot();
    const mergedPrefs = Object.create(null);
    if (active.prefs && typeof active.prefs === 'object') {
        for (const [k, v] of Object.entries(active.prefs)) {
            if ((deletedSongKeys.has(k) || (typeof k === 'string' && k.startsWith('we-dir:') && weDirMvPaths.size === 0)) && !permanentlyDeletedSongKeys.has(k)) {
                mergedPrefs[k] = Boolean(v);
            }
        }
    }
    for (const [k, v] of Object.entries(snap.prefs)) {
        mergedPrefs[k] = v;
    }
    active.order = (isShuffle && basePlaylistOrder.length) ? [...basePlaylistOrder] : snap.order;
    active.prefs = mergedPrefs;
    active.currentSongKey = snap.currentSongKey;
}

function normalizePlaylistEntry(raw, fallbackIdx = 0) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = sanitizePlainObject(raw);
    const id = (typeof obj.id === 'string' && obj.id.trim())
        ? obj.id.trim().slice(0, 64)
        : (fallbackIdx === 0 ? 'default' : `pl-${fallbackIdx}`);
    const name = (typeof obj.name === 'string' && obj.name.trim())
        ? obj.name.trim().slice(0, MAX_PLAYLIST_NAME_LEN)
        : (id === 'default' || fallbackIdx === 0 ? 'Playlist' : `Playlist ${fallbackIdx + 1}`);
    const isDefault = Boolean(obj.isDefault || id === 'default');
    const order = Array.isArray(obj.order)
        ? obj.order.filter((k) => typeof k === 'string' && k.length > 0)
        : [...basePlaylistOrder];
    const prefs = Object.create(null);
    if (obj.prefs && typeof obj.prefs === 'object' && !Array.isArray(obj.prefs)) {
        const cleanPrefs = sanitizePlainObject(obj.prefs);
        for (const [k, v] of Object.entries(cleanPrefs)) {
            if (typeof k === 'string' && k.length > 0) prefs[k] = Boolean(v);
        }
    }
    const currentSongKey = (typeof obj.currentSongKey === 'string' && obj.currentSongKey.length > 0)
        ? obj.currentSongKey
        : null;
    return { id, name, isDefault, order, prefs, currentSongKey };
}

function ensureInitialPlaylist() {
    if (userPlaylists.length > 0) return;
    const snap = buildPlaylistRuntimeSnapshot();
    userPlaylists = [{
        id: 'default',
        name: 'Playlist',
        isDefault: true,
        order: snap.order.length ? snap.order : [...basePlaylistOrder],
        prefs: snap.prefs,
        currentSongKey: snap.currentSongKey
    }];
    activePlaylistId = 'default';
}

function applyPlaylistEntryToRuntime(entry) {
    if (!entry || playlist.length === 0) return 0;
    const order = Array.isArray(entry.order) && entry.order.length > 0 ? entry.order : basePlaylistOrder;
    playlist.sort((a, b) => {
        const idxA = order.indexOf(getSongKey(a));
        const idxB = order.indexOf(getSongKey(b));
        return (idxA === -1 ? Number.MAX_SAFE_INTEGER : idxA) - (idxB === -1 ? Number.MAX_SAFE_INTEGER : idxB);
    });

    const prefs = entry.prefs && typeof entry.prefs === 'object' ? entry.prefs : {};
    let selectedCount = 0;
    playlist.forEach((song) => {
        const key = getSongKey(song);
        if (Object.prototype.hasOwnProperty.call(prefs, key)) {
            song.selected = Boolean(prefs[key]);
        } else {
            song.selected = entry.isDefault ? (song.default !== false) : false;
        }
        if (song.selected) selectedCount++;
    });
    if (selectedCount === 0 && playlist.length > 0 && entry.isDefault) {
        playlist[0].selected = true;
    }
    basePlaylistOrder = playlist.map((s) => getSongKey(s));
    if (isShuffle) {
        shuffleSelectedSongs();
    }

    if (entry.currentSongKey) {
        const keyIdx = playlist.findIndex((s) => getSongKey(s) === entry.currentSongKey && s.selected);
        if (keyIdx !== -1) return keyIdx;
    }
    const firstSelected = playlist.findIndex((s) => s.selected);
    return firstSelected !== -1 ? firstSelected : 0;
}

function generateUniquePlaylistName() {
    const used = new Set(userPlaylists.map((p) => p.name.toLowerCase()));
    let n = userPlaylists.length + 1;
    if (n < 2) n = 2;
    while (used.has(`playlist ${n}`)) {
        n++;
    }
    return `Playlist ${n}`;
}

function closePlaylistOsk() {
    if (plOsk) plOsk.style.display = 'none';
    if (plKbdBtn) {
        plKbdBtn.classList.remove('active');
        plKbdBtn.setAttribute('aria-expanded', 'false');
    }
}

function restoreHiddenPlaylistRows() {
    if (!plDropdownList) return;
    plDropdownList.querySelectorAll('.pl-dropdown-row').forEach((row) => {
        row.style.display = '';
    });
}

function setPlaylistRenameMode(playlistId) {
    const target = playlistId ? userPlaylists.find((p) => p.id === playlistId) : null;
    renamingPlaylistId = target ? target.id : null;
    restoreHiddenPlaylistRows();

    if (!target) {
        closePlaylistOsk();
        if (plDropdownManage && plDropdownMenu && plDropdownManage.parentNode !== plDropdownMenu) {
            plDropdownMenu.appendChild(plDropdownManage);
        }
        if (plDropdownManage) plDropdownManage.style.display = 'none';
        if (plNewTriggerBtn) plNewTriggerBtn.style.display = 'flex';
        if (plSaveNameBtn) plSaveNameBtn.title = t('saveBtn', 'Save');
        if (plNameInput) {
            plNameInput.placeholder = t('newPlaylistPlaceholder', 'New playlist name...');
            plNameInput.value = '';
        }
        return;
    }

    if (plNewTriggerBtn) plNewTriggerBtn.style.display = 'flex';
    const targetRow = plDropdownList
        ? Array.from(plDropdownList.querySelectorAll('.pl-dropdown-row')).find((r) => r.dataset.playlistId === target.id)
        : null;
    if (targetRow) targetRow.style.display = 'none';
    if (plDropdownManage && plDropdownMenu && plDropdownManage.parentNode !== plDropdownMenu) {
        plDropdownMenu.appendChild(plDropdownManage);
    }
    if (plDropdownManage) plDropdownManage.style.display = 'flex';
    if (plSaveNameBtn) plSaveNameBtn.title = t('savePlaylistNameTitle', 'Save Playlist Name');
    if (plNameInput) {
        plNameInput.placeholder = t('renamePlaylistPlaceholder', 'Rename playlist...');
        plNameInput.value = target.name;
    }
}

function openPlaylistCreateMode() {
    renamingPlaylistId = null;
    restoreHiddenPlaylistRows();
    if (plDropdownManage && plDropdownMenu && plDropdownManage.parentNode !== plDropdownMenu) {
        plDropdownMenu.appendChild(plDropdownManage);
    }
    if (plNewTriggerBtn) plNewTriggerBtn.style.display = 'none';
    if (plDropdownManage) plDropdownManage.style.display = 'flex';
    if (plSaveNameBtn) plSaveNameBtn.title = t('addPlaylistTitle', 'Add Playlist');
    if (plNameInput) {
        plNameInput.placeholder = t('newPlaylistPlaceholder', 'New playlist name...');
        plNameInput.value = '';
        plNameInput.focus();
    }
}

function closePlaylistDropdown() {
    if (plDropdownMenu) plDropdownMenu.style.display = 'none';
    if (plDropdownBtn) plDropdownBtn.setAttribute('aria-expanded', 'false');
    closePlaylistOsk();
    setPlaylistRenameMode(null);
}

function openPlaylistDropdown() {
    if (!plDropdownMenu || !plDropdownBtn) return;
    setPlaylistRenameMode(null);
    renderPlaylistDropdown();
    plDropdownMenu.style.display = 'flex';
    plDropdownBtn.setAttribute('aria-expanded', 'true');
}

function renderPlaylistDropdown() {
    ensureInitialPlaylist();
    const active = getActivePlaylistObj();
    if (plDropdownLabel) {
        plDropdownLabel.textContent = active ? getPlaylistDisplayName(active) : t('defaultPlaylistName', 'Playlist');
    }
    if (!plDropdownList) return;
    if (plDropdownManage && plDropdownMenu && plDropdownList.contains(plDropdownManage)) {
        plDropdownMenu.appendChild(plDropdownManage);
    }
    plDropdownList.innerHTML = '';

    userPlaylists.forEach((pl) => {
        const isActive = active && pl.id === active.id;
        const displayName = getPlaylistDisplayName(pl);
        const row = document.createElement('div');
        row.className = `pl-dropdown-row${isActive ? ' active' : ''}`;
        row.dataset.playlistId = pl.id;

        const selectBtn = document.createElement('button');
        selectBtn.type = 'button';
        selectBtn.className = 'pl-dropdown-row-select thin-font';
        selectBtn.setAttribute('role', 'option');
        selectBtn.setAttribute('aria-selected', String(Boolean(isActive)));
        selectBtn.textContent = displayName;
        selectBtn.title = displayName;
        selectBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            switchActivePlaylist(pl.id);
        });
        row.appendChild(selectBtn);

        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.className = 'pl-row-icon-btn';
        const renameLabel = `${t('renamePrefix', 'Rename ')}${displayName}`;
        renameBtn.title = renameLabel;
        renameBtn.setAttribute('aria-label', renameLabel);
        renameBtn.innerHTML = '<i class="fas fa-pen" aria-hidden="true"></i>';
        renameBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            setPlaylistRenameMode(pl.id);
            plNameInput?.focus();
        });
        row.appendChild(renameBtn);

        if (!pl.isDefault && userPlaylists.length > 1) {
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'pl-row-icon-btn danger';
            const delLabel = `${t('deletePrefix', 'Delete ')}${displayName}`;
            delBtn.title = delLabel;
            delBtn.setAttribute('aria-label', delLabel);
            delBtn.innerHTML = '<i class="fas fa-trash" aria-hidden="true"></i>';
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                deletePlaylist(pl.id);
            });
            row.appendChild(delBtn);
        }

        plDropdownList.appendChild(row);
    });
}

async function applyActivePlaylistQueue(targetPl) {
    const prevSongKey = playlist[currentIndex] ? getSongKey(playlist[currentIndex]) : null;
    const wasPlaying = isPlaying;
    plOffset = 0;
    currentIndex = applyPlaylistEntryToRuntime(targetPl);
    const nextSongObj = playlist[currentIndex];
    const nextSongKey = nextSongObj ? getSongKey(nextSongObj) : null;
    const sameSongLoaded = Boolean(
        prevSongKey &&
        nextSongKey === prevSongKey &&
        audio &&
        audio.getAttribute('src')
    );

    renderPlaylistDropdown();
    renderPlaylist();
    saveUserPlaylists();
    saveState();

    if (!sameSongLoaded && playlist.length > 0) {
        if (wasPlaying) {
            doTransition(async () => {
                if (activePlaylistId !== targetPl.id) return;
                const loaded = await loadSong(currentIndex);
                if (!loaded) return;
                if (wasPlaying && !isWallpaperPaused && activePlaylistId === targetPl.id) {
                    playSong();
                } else if (isPlaying) {
                    pauseSong();
                }
            }, 'song');
        } else {
            await loadSong(currentIndex);
        }
    } else {
        applyBackground();
        renderBgGrid();
    }
}

function switchActivePlaylist(targetId) {
    ensureInitialPlaylist();
    syncActivePlaylistFromRuntime();
    const target = userPlaylists.find((pl) => pl.id === targetId);
    if (!target) return;
    if (target.id === activePlaylistId) {
        closePlaylistDropdown();
        return;
    }
    activePlaylistId = target.id;
    closePlaylistDropdown();
    applyActivePlaylistQueue(target);
}

function createPlaylist(rawName) {
    ensureInitialPlaylist();
    syncActivePlaylistFromRuntime();
    if (userPlaylists.length >= MAX_PLAYLISTS) {
        return null;
    }
    const trimmed = String(rawName || '').trim().slice(0, MAX_PLAYLIST_NAME_LEN);
    const cleanName = trimmed || generateUniquePlaylistName();
    if (userPlaylists.some((pl) => pl.name.toLowerCase() === cleanName.toLowerCase())) {
        return null;
    }

    const defaultPrefs = Object.create(null);
    playlist.forEach((song) => {
        defaultPrefs[getSongKey(song)] = false;
    });
    const order = basePlaylistOrder.length ? [...basePlaylistOrder] : playlist.map((s) => getSongKey(s));
    const entry = {
        id: `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        isDefault: false,
        order,
        prefs: defaultPrefs,
        currentSongKey: null
    };
    userPlaylists.push(entry);
    activePlaylistId = entry.id;
    setPlaylistRenameMode(null);
    closePlaylistOsk();
    applyActivePlaylistQueue(entry);
    return entry;
}

function renamePlaylist(targetId, rawName) {
    ensureInitialPlaylist();
    const target = userPlaylists.find((pl) => pl.id === targetId);
    if (!target) return false;
    const cleanName = String(rawName || '').trim().slice(0, MAX_PLAYLIST_NAME_LEN);
    if (!cleanName) {
        return false;
    }
    if (userPlaylists.some((pl) => pl.id !== targetId && pl.name.toLowerCase() === cleanName.toLowerCase())) {
        return false;
    }
    target.name = cleanName;
    setPlaylistRenameMode(null);
    closePlaylistOsk();
    renderPlaylistDropdown();
    saveUserPlaylists();
    saveState();
    return true;
}

function deletePlaylist(targetId) {
    ensureInitialPlaylist();
    const idx = userPlaylists.findIndex((pl) => pl.id === targetId);
    if (idx === -1) return false;
    const target = userPlaylists[idx];
    if (target.isDefault || userPlaylists.length <= 1) {
        return false;
    }
    const wasActive = target.id === activePlaylistId;
    userPlaylists.splice(idx, 1);
    if (renamingPlaylistId === targetId) setPlaylistRenameMode(null);
    if (wasActive) {
        const nextActive = userPlaylists.find((pl) => pl.isDefault) || userPlaylists[0];
        activePlaylistId = nextActive.id;
        applyActivePlaylistQueue(nextActive);
    } else {
        renderPlaylistDropdown();
        saveUserPlaylists();
        saveState();
    }
    return true;
}

function submitPlaylistNameForm() {
    const raw = plNameInput ? plNameInput.value : '';
    if (renamingPlaylistId) {
        renamePlaylist(renamingPlaylistId, raw);
    } else {
        createPlaylist(raw);
    }
}

plDropdownBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = plDropdownMenu && plDropdownMenu.style.display !== 'none';
    if (isOpen) closePlaylistDropdown();
    else openPlaylistDropdown();
});

plDropdownMenu?.addEventListener('click', (e) => {
    e.stopPropagation();
});

plNewTriggerBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openPlaylistCreateMode();
});

plSaveNameBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    submitPlaylistNameForm();
});

plCancelRenameBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    setPlaylistRenameMode(null);
});

if (plNameInput) {
    plNameInput.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        plNameInput.focus();
    });
    ['keydown', 'keypress', 'keyup'].forEach((evtName) => {
        plNameInput.addEventListener(evtName, (e) => {
            e.stopPropagation();
        });
    });
    plNameInput.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
            e.preventDefault();
            submitPlaylistNameForm();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            if (plDropdownManage && plDropdownManage.style.display !== 'none') {
                setPlaylistRenameMode(null);
            } else {
                closePlaylistDropdown();
            }
        }
    });
}

function closePlaylistSearchOsk() {
    if (plSearchOsk) plSearchOsk.style.display = 'none';
    if (plSearchKbdBtn) {
        plSearchKbdBtn.classList.remove('active');
        plSearchKbdBtn.setAttribute('aria-expanded', 'false');
    }
}

function getFilteredPlaylistEntries() {
    const q = plSearchQuery.trim().toLowerCase();
    if (!q) return playlist.map((song, idx) => ({ song, idx }));
    const qNoSpace = q.replace(/\s+/g, '');
    const rawByKey = new Map(rawBuiltinMasterSongs.map((m) => [normBuiltinKey(m && m.musicFile), m]));
    return playlist.reduce((acc, song, idx) => {
        const hay = [];
        const pushMeta = (obj) => {
            if (!obj) return;
            if (typeof obj.title === 'object' && obj.title !== null) hay.push(...Object.values(obj.title));
            else if (typeof obj.title === 'string') hay.push(obj.title);
            if (typeof obj.artist === 'object' && obj.artist !== null) hay.push(...Object.values(obj.artist));
            else if (typeof obj.artist === 'string') hay.push(obj.artist);
        };
        hay.push(getDisplayTitle(song), getDisplayArtist(song));
        pushMeta(song);
        if (song.builtinOrigKey) pushMeta(rawByKey.get(normBuiltinKey(song.builtinOrigKey)));
        for (const v of [...hay]) {
            if (typeof v === 'string' && /[\u3040-\u30ff]/.test(v)) {
                hay.push(transliterateKanaToRomaji(v));
            }
        }
        const matched = hay.some((v) => {
            if (typeof v !== 'string' || !v) return false;
            const low = v.toLowerCase();
            return low.includes(q) || (qNoSpace && low.replace(/\s+/g, '').includes(qNoSpace));
        });
        if (matched) acc.push({ song, idx });
        return acc;
    }, []);
}

if (plSearchInput) {
    plSearchInput.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        plSearchInput.focus();
    });
    ['keydown', 'keypress', 'keyup'].forEach((evtName) => {
        plSearchInput.addEventListener(evtName, (e) => {
            e.stopPropagation();
        });
    });
    plSearchInput.addEventListener('input', () => {
        plSearchQuery = plSearchInput.value;
        if (plSearchClearBtn) {
            plSearchClearBtn.style.display = plSearchQuery.length > 0 ? 'inline-flex' : 'none';
        }
        plOffset = 0;
        renderPlaylist();
    });
    plSearchInput.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            if (plSearchQuery.length > 0) {
                plSearchQuery = '';
                plSearchInput.value = '';
                if (plSearchClearBtn) plSearchClearBtn.style.display = 'none';
                plOffset = 0;
                renderPlaylist();
            } else {
                closePlaylistSearchOsk();
                plSearchInput.blur();
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            closePlaylistSearchOsk();
        }
    });
}

plSearchClearBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    plSearchQuery = '';
    if (plSearchInput) plSearchInput.value = '';
    plSearchClearBtn.style.display = 'none';
    plOffset = 0;
    renderPlaylist();
    plSearchInput?.focus();
});

document.addEventListener('click', (e) => {
    if (plDropdownMenu && plDropdownMenu.style.display !== 'none') {
        if (!(e.target instanceof Node) || !playlistSwitcher?.contains(e.target)) {
            closePlaylistDropdown();
        }
    }
    if (plSearchOsk && plSearchOsk.style.display !== 'none') {
        const searchRow = document.getElementById('pl-search-row');
        if (!(e.target instanceof Node) || !searchRow?.contains(e.target)) {
            closePlaylistSearchOsk();
        }
    }
}, true);

function renderPlaylist() {
    if (!playlistItemsContainer) return;
    playlistItemsContainer.innerHTML = '';

    const activePlObj = getActivePlaylistObj();
    const isSearching = plSearchQuery.trim().length > 0;
    const filteredEntries = getFilteredPlaylistEntries();

    if (plSelectAll) {
        plSelectAll.checked = playlist.length > 0 && playlist.every((s) => s.selected);
    }

    let totalSelectedSec = 0;
    playlist.forEach((song) => {
        if (song.selected && typeof song.durationSec === 'number') {
            totalSelectedSec += song.durationSec;
        }
    });
    if (playlistTotalTimeEl) {
        playlistTotalTimeEl.innerText = formatTotalTime(totalSelectedSec);
    }

    if (!document.getElementById('playlist-items-wrapper')) {
        const wrapper = document.createElement('div');
        wrapper.id = 'playlist-items-wrapper';
        Object.assign(wrapper.style, {
            display: 'flex',
            flexDirection: 'row',
            flex: '1',
            overflow: 'hidden'
        });
        playlistItemsContainer.parentNode.insertBefore(wrapper, playlistItemsContainer);
        wrapper.appendChild(playlistItemsContainer);
        Object.assign(playlistItemsContainer.style, {
            flex: '1',
            display: 'flex',
            flexDirection: 'column'
        });

        const scrollbar = document.createElement('div');
        scrollbar.id = 'playlist-scrollbar';
        Object.assign(scrollbar.style, {
            width: '3.4vh',
            display: 'flex',
            flexDirection: 'column',
            borderLeft: '1px solid rgba(var(--text-color-rgb),0.1)'
        });

        const makeScrollBtn = (id, iconClass, flexWeight, label, onClick) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = id;
            btn.setAttribute('aria-label', label);
            btn.title = label;
            btn.innerHTML = `<i class="fas ${iconClass}"></i>`;
            Object.assign(btn.style, {
                flex: flexWeight,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                border: 'none',
                padding: '0',
                font: 'inherit',
                color: 'var(--text-color)',
                fontSize: '16px',
                background: 'rgba(var(--text-color-rgb),0.05)',
                transition: 'opacity 0.2s, background 0.2s'
            });
            btn.onmouseover = () => {
                if (btn.style.pointerEvents !== 'none') btn.style.background = 'rgba(var(--text-color-rgb),0.2)';
            };
            btn.onmouseout = () => {
                if (btn.style.pointerEvents !== 'none') btn.style.background = 'rgba(var(--text-color-rgb),0.05)';
            };
            btn.onclick = onClick;
            return btn;
        };

        scrollbar.appendChild(makeScrollBtn('pl-btn-double-up', 'fa-angles-up', '0 0 2.6vh', 'Scroll Playlist Up Page', () => {
            if (plOffset > 0) {
                plOffset = Math.max(0, plOffset - PL_LIMIT);
                renderPlaylist();
            }
        }));
        scrollbar.appendChild(makeScrollBtn('pl-btn-up', 'fa-chevron-up', '0 0 2.9vh', 'Scroll Playlist Up', () => {
            if (plOffset > 0) {
                plOffset--;
                renderPlaylist();
            }
        }));

        const scrollTrack = document.createElement('div');
        scrollTrack.id = 'pl-scroll-track';
        scrollTrack.setAttribute('aria-hidden', 'true');
        const scrollThumb = document.createElement('div');
        scrollThumb.id = 'pl-scroll-thumb';
        scrollTrack.appendChild(scrollThumb);
        scrollbar.appendChild(scrollTrack);

        scrollbar.appendChild(makeScrollBtn('pl-btn-down', 'fa-chevron-down', '0 0 2.9vh', 'Scroll Playlist Down', () => {
            const curMax = Math.max(0, getFilteredPlaylistEntries().length - PL_LIMIT);
            if (plOffset < curMax) {
                plOffset++;
                renderPlaylist();
            }
        }));
        scrollbar.appendChild(makeScrollBtn('pl-btn-double-down', 'fa-angles-down', '0 0 2.6vh', 'Scroll Playlist Down Page', () => {
            const curMax = Math.max(0, getFilteredPlaylistEntries().length - PL_LIMIT);
            if (plOffset < curMax) {
                plOffset = Math.min(curMax, plOffset + PL_LIMIT);
                renderPlaylist();
            }
        }));

        let isPlScrollDragging = false;
        const jumpScrollFromPointer = (clientY) => {
            const curMax = Math.max(0, getFilteredPlaylistEntries().length - PL_LIMIT);
            if (curMax <= 0) return;
            const rect = scrollTrack.getBoundingClientRect();
            const thumbH = scrollThumb.getBoundingClientRect().height || rect.height * 0.25;
            const usable = Math.max(1, rect.height - thumbH);
            const ratio = Math.min(1, Math.max(0, (clientY - rect.top - thumbH / 2) / usable));
            const nextOff = Math.round(ratio * curMax);
            if (nextOff !== plOffset) {
                plOffset = nextOff;
                renderPlaylist();
            }
        };
        scrollTrack.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            isPlScrollDragging = true;
            scrollTrack.classList.add('is-dragging');
            jumpScrollFromPointer(e.clientY);
        });
        window.addEventListener('mousemove', (e) => {
            if (isPlScrollDragging) jumpScrollFromPointer(e.clientY);
        });
        const stopPlScrollDrag = () => {
            if (!isPlScrollDragging) return;
            isPlScrollDragging = false;
            scrollTrack.classList.remove('is-dragging');
        };
        window.addEventListener('mouseup', stopPlScrollDrag);
        window.addEventListener('blur', stopPlScrollDrag);
        window.addEventListener('contextmenu', stopPlScrollDrag);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) stopPlScrollDrag();
        });

        wrapper.addEventListener('wheel', (e) => {
            const curMax = Math.max(0, getFilteredPlaylistEntries().length - PL_LIMIT);
            if (curMax <= 0) return;
            e.preventDefault();
            const dir = Math.sign(e.deltaY);
            if (dir === 0) return;
            const nextOff = Math.max(0, Math.min(curMax, plOffset + dir));
            if (nextOff !== plOffset) {
                plOffset = nextOff;
                renderPlaylist();
            }
        }, { passive: false });

        wrapper.appendChild(scrollbar);
    }

    const maxOffset = Math.max(0, filteredEntries.length - PL_LIMIT);
    if (plOffset > maxOffset) plOffset = maxOffset;

    const canUp = plOffset > 0;
    const canDown = plOffset < maxOffset;
    const setScrollState = (id, enabled) => {
        const el = document.getElementById(id);
        if (el) {
            el.disabled = !enabled;
            el.style.opacity = enabled ? '1' : '0.3';
            el.style.pointerEvents = enabled ? 'auto' : 'none';
        }
    };
    setScrollState('pl-btn-double-up', canUp);
    setScrollState('pl-btn-up', canUp);
    setScrollState('pl-btn-down', canDown);
    setScrollState('pl-btn-double-down', canDown);

    const scrollThumbEl = document.getElementById('pl-scroll-thumb');
    const scrollTrackEl = document.getElementById('pl-scroll-track');
    if (scrollThumbEl && scrollTrackEl) {
        if (filteredEntries.length <= PL_LIMIT) {
            scrollThumbEl.style.height = '100%';
            scrollThumbEl.style.top = '0%';
            scrollTrackEl.style.opacity = '0.35';
            scrollTrackEl.style.pointerEvents = 'none';
        } else {
            const thumbPct = Math.max(14, (PL_LIMIT / filteredEntries.length) * 100);
            const thumbTopPct = maxOffset > 0 ? (plOffset / maxOffset) * (100 - thumbPct) : 0;
            scrollThumbEl.style.height = `${thumbPct.toFixed(1)}%`;
            scrollThumbEl.style.top = `${thumbTopPct.toFixed(1)}%`;
            scrollTrackEl.style.opacity = '1';
            scrollTrackEl.style.pointerEvents = 'auto';
        }
    }

    if (filteredEntries.length === 0) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'pl-search-empty thin-font';
        emptyEl.textContent = t('noMatchingSongs', 'No matching songs');
        playlistItemsContainer.appendChild(emptyEl);
        updateRestoreButtonsUI();
        return;
    }

    const canDeleteSongs = playlist.length > 1;
    const removeLabel = escapeHtml(t('removeSongTitle', 'Remove Song'));
    const editLabel = escapeHtml(t('editSongTitle', 'Edit Custom Song'));

    filteredEntries.slice(plOffset, plOffset + PL_LIMIT).forEach(({ song, idx }) => {
        const row = document.createElement('div');
        row.className = `playlist-item${idx === currentIndex ? ' active-item' : ''}`;
        row.dataset.index = String(idx);
        row.dataset.reorderKey = getSongKey(song);
        Object.assign(row.style, { flex: '1', minHeight: '0', overflow: 'hidden' });

        const displayTitle = getDisplayTitle(song);
        const safeTitle = escapeHtml(displayTitle);
        const canEditSong = Boolean(song.isIdbCustom || (song.isDiskCustom && localDiskApiAvailable) || isBuiltinEditable(song));
        const editBtnHtml = canEditSong
            ? `<button type="button" class="pl-edit-btn" data-index="${idx}" aria-label="${editLabel}: ${safeTitle}" title="${editLabel}"><i class="fas fa-pen" aria-hidden="true"></i></button>`
            : '';
        const deleteBtnHtml = canDeleteSongs
            ? `<button type="button" class="pl-delete-btn" data-index="${idx}" aria-label="${removeLabel}: ${safeTitle}" title="${removeLabel}"><i class="fas fa-trash" aria-hidden="true"></i></button>`
            : '';
        const reorderHtml = isSearching ? '' : `
                <div style="display:flex;flex-direction:column;gap:0.3vh;">
                    <button type="button" class="reorder-up" data-index="${idx}" aria-label="Move ${safeTitle} up" title="Move Up"><i class="fas fa-chevron-up"></i></button>
                    <button type="button" class="reorder-down" data-index="${idx}" aria-label="Move ${safeTitle} down" title="Move Down"><i class="fas fa-chevron-down"></i></button>
                </div>`;
        const safeCoverUrl = sanitizeDisplayImgUrl(song.coverImage || '');
        const coverHtml = safeCoverUrl
            ? `<img src="${escapeHtml(safeCoverUrl)}" class="pl-cover" data-index="${idx}" alt="${safeTitle} cover"><div class="pl-cover-fallback" data-index="${idx}" style="display:none;" aria-hidden="true"><i class="fas fa-music"></i></div>`
            : `<div class="pl-cover-fallback" data-index="${idx}" role="button" tabindex="0" aria-label="Play ${safeTitle}"><i class="fas fa-music"></i></div>`;
        const actionBtnsHtml = (editBtnHtml || deleteBtnHtml)
            ? `<div class="pl-row-actions">${deleteBtnHtml}${editBtnHtml}</div>`
            : '';
        row.innerHTML = `
            <input type="checkbox" class="pl-checkbox" data-index="${idx}" aria-label="Select ${safeTitle}" ${song.selected ? 'checked' : ''}>
            ${coverHtml}
            <div class="pl-info" data-index="${idx}" role="button" tabindex="0" aria-label="Play ${safeTitle}">
                <div class="pl-title"></div>
                <div class="pl-artist"></div>
            </div>
            <div class="pl-duration" style="display:flex;align-items:center;gap:0.8vh;justify-content:flex-end;min-width:60px;flex-shrink:0;">
                <span>${formatTime(song.durationSec)}</span>
                ${reorderHtml}
                ${actionBtnsHtml}
            </div>`;
        const plCoverEl = row.querySelector('img.pl-cover');
        if (plCoverEl) {
            plCoverEl.addEventListener('error', () => {
                plCoverEl.style.display = 'none';
                const fb = plCoverEl.nextElementSibling;
                if (fb) fb.style.display = 'inline-flex';
            });
        }

        applyMarquee(row.querySelector('.pl-title'), displayTitle);
        applyMarquee(row.querySelector('.pl-artist'), getDisplayArtist(song));
        playlistItemsContainer.appendChild(row);
    });

    playlistItemsContainer.querySelectorAll('.pl-checkbox').forEach((chk) => {
        chk.addEventListener('change', (e) => {
            const idx = parseInt(e.target.dataset.index, 10);
            const requireOne = !activePlObj || activePlObj.isDefault;
            if (!e.target.checked && requireOne && playlist.filter((s) => s.selected).length <= 1) {
                e.target.checked = true;
                return;
            }
            playlist[idx].selected = e.target.checked;
            saveState();
            renderPlaylist();
        });
    });

    playlistItemsContainer.querySelectorAll('.pl-cover, .pl-cover-fallback, .pl-info').forEach((el) => {
        el.addEventListener('click', (e) => {
            const idx = parseInt(e.currentTarget.dataset.index, 10);
            const targetKey = playlist[idx] ? getSongKey(playlist[idx]) : '';
            doTransition(async () => {
                const liveIdx = targetKey ? playlist.findIndex((s) => getSongKey(s) === targetKey) : idx;
                if (liveIdx < 0 || !playlist[liveIdx]) return;
                currentIndex = liveIdx;
                const loaded = await loadSong(currentIndex);
                if (!loaded) return;
                if (!isWallpaperPaused) playSong();
                else if (isPlaying) pauseSong();
            });
        });
    });

    playlistItemsContainer.querySelectorAll('.pl-info, .pl-cover-fallback[tabindex="0"]').forEach((el) => {
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                el.click();
            }
        });
    });

    playlistItemsContainer.querySelectorAll('.reorder-up').forEach((el) => {
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            moveSong(parseInt(e.currentTarget.dataset.index, 10), -1);
        });
    });

    playlistItemsContainer.querySelectorAll('.reorder-down').forEach((el) => {
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            moveSong(parseInt(e.currentTarget.dataset.index, 10), 1);
        });
    });

    playlistItemsContainer.querySelectorAll('.pl-edit-btn').forEach((el) => {
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            const idx = parseInt(e.currentTarget.dataset.index, 10);
            const song = playlist[idx];
            if (song && (song.isIdbCustom || (song.isDiskCustom && localDiskApiAvailable) || isBuiltinEditable(song))) openEditSongModal(song);
        });
    });

    playlistItemsContainer.querySelectorAll('.pl-delete-btn').forEach((el) => {
        el.addEventListener('click', async (e) => {
            e.stopPropagation();
            const idx = parseInt(e.currentTarget.dataset.index, 10);
            const song = playlist[idx];
            const targetKey = song ? getSongKey(song) : null;
            const name = song ? getDisplayTitle(song) : 'Track';
            const artist = song ? getDisplayArtist(song) : '';
            const thumb = song ? (song.coverImage || '') : '';
            const msg = t('confirmDeleteSong', 'Remove "$1" from the playlist?').replace('$1', () => name);
            const confirmed = await showDeleteConfirm({
                message: msg,
                title: name,
                sub: artist,
                thumb: thumb,
                isBg: false,
                hint: t('confirmDeleteSongHint', 'You can restore removed songs anytime using the Restore button in the playlist footer.')
            });
            if (confirmed && targetKey) {
                const liveIdx = playlist.findIndex((s) => getSongKey(s) === targetKey);
                if (liveIdx !== -1) removeSongAtIndex(liveIdx);
            }
        });
    });
    updateRestoreButtonsUI();
}

function removeSongAtIndex(idx) {
    if (idx < 0 || idx >= playlist.length || playlist.length <= 1) return;
    const song = playlist[idx];
    const songKey = getSongKey(song);
    const wasCurrent = idx === currentIndex;
    const wasPlaying = isPlaying;

    const activePl = getActivePlaylistObj();
    if (activePl) {
        if (!activePl.prefs || typeof activePl.prefs !== 'object') activePl.prefs = Object.create(null);
        activePl.prefs[songKey] = Boolean(song.selected);
    }
    deletedSongKeys.add(songKey);
    playlist.splice(idx, 1);
    basePlaylistOrder = basePlaylistOrder.filter((k) => k !== songKey);

    if (!playlist.some((s) => s.selected) && playlist.length > 0) {
        playlist[0].selected = true;
    }
    if (wasCurrent) {
        currentIndex = Math.min(idx, playlist.length - 1);
    } else if (idx < currentIndex) {
        currentIndex--;
    }
    plOffset = Math.min(plOffset, Math.max(0, playlist.length - PL_LIMIT));

    updateRestoreButtonsUI();
    updateLangButtonVisibility();
    saveUserPlaylists();
    if (wasCurrent) {
        renderPlaylist();
        saveState();
        doTransition(async () => {
            const loaded = await loadSong(currentIndex);
            if (!loaded) return;
            if (wasPlaying && !isWallpaperPaused) playSong();
            else if (isPlaying) pauseSong();
        }, 'remove');
    } else {
        renderPlaylist();
        saveState();
    }
}

function restoreDeletedSongs() {
    if (deletedSongKeys.size === 0 || allMasterSongs.length === 0) return;
    const existingKeys = new Set(playlist.map((s) => getSongKey(s)));
    const activePl = getActivePlaylistObj();
    const prefs = (activePl && activePl.prefs) ? activePl.prefs : {};
    for (const master of allMasterSongs) {
        const key = getSongKey(master);
        if (deletedSongKeys.has(key) && !permanentlyDeletedSongKeys.has(key) && !existingKeys.has(key)) {
            const restored = { ...master };
            restored.selected = Object.prototype.hasOwnProperty.call(prefs, key)
                ? Boolean(prefs[key])
                : ((!activePl || activePl.isDefault) ? (restored.default !== false) : false);
            playlist.push(restored);
            existingKeys.add(key);
            if (!basePlaylistOrder.includes(key)) basePlaylistOrder.push(key);
        }
    }
    deletedSongKeys.clear();
    renderPlaylist();
    updateRestoreButtonsUI();
    updateLangButtonVisibility();
    saveUserPlaylists();
    saveState();
    extractAudioDurations().then((updated) => {
        if (updated && typeof renderPlaylist === 'function') renderPlaylist();
    }).catch(() => {});
}

plRestoreSongsBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openRestoreModal('songs');
});

function moveSongTo(fromIdx, toIdx, { commit = true } = {}) {
    if (fromIdx < 0 || fromIdx >= playlist.length || toIdx < 0 || toIdx >= playlist.length || fromIdx === toIdx) {
        return false;
    }
    const currentSong = playlist[currentIndex];
    const [moved] = playlist.splice(fromIdx, 1);
    playlist.splice(toIdx, 0, moved);
    currentIndex = playlist.indexOf(currentSong);
    if (!isShuffle) basePlaylistOrder = playlist.map((s) => getSongKey(s));
    if (toIdx < plOffset) plOffset = toIdx;
    else if (toIdx >= plOffset + PL_LIMIT) plOffset = toIdx - PL_LIMIT + 1;
    renderPlaylist();
    if (commit) saveState();
    return true;
}

function moveSong(fromIdx, delta) {
    moveSongTo(fromIdx, fromIdx + delta);
}

attachHoldReorder({
    container: playlistItemsContainer,
    itemSelector: '.playlist-item',
    ignoreSelector: '.pl-checkbox, .reorder-up, .reorder-down, .pl-edit-btn, .pl-delete-btn',
    canDragItem: () => !plSearchQuery.trim(),
    onSwap: (activeKey, overKey) => {
        const fromIdx = playlist.findIndex((s) => getSongKey(s) === activeKey);
        const toIdx = playlist.findIndex((s) => getSongKey(s) === overKey);
        return moveSongTo(fromIdx, toIdx, { commit: false });
    },
    onEdgeScroll: (dir, activeKey) => {
        const maxOffset = Math.max(0, playlist.length - PL_LIMIT);
        const nextOffset = Math.max(0, Math.min(maxOffset, plOffset + dir));
        if (nextOffset === plOffset) return false;
        plOffset = nextOffset;
        const fromIdx = playlist.findIndex((s) => getSongKey(s) === activeKey);
        const targetIdx = dir < 0 ? plOffset : Math.min(playlist.length - 1, plOffset + PL_LIMIT - 1);
        if (fromIdx !== -1 && fromIdx !== targetIdx) {
            return moveSongTo(fromIdx, targetIdx, { commit: false });
        }
        renderPlaylist();
        return true;
    },
    onCommit: () => {
        saveState();
    }
});

plSelectAll?.addEventListener('change', (e) => {
    const selectAll = e.target.checked;
    const activePlObj = getActivePlaylistObj();
    const requireOne = !activePlObj || activePlObj.isDefault;
    if (selectAll) {
        playlist.forEach((song) => { song.selected = true; });
    } else {
        playlist.forEach((song, idx) => { song.selected = requireOne ? (idx === currentIndex) : false; });
    }
    saveState();
    renderPlaylist();
});

/* ==========================================================================
   Audio Playback & Transport Controls
   ========================================================================== */
async function loadSong(idx) {
    if (!playlist[idx]) return false;
    cancelVolumeFade();
    if (audio) {
        audio.volume = isMuted ? 0 : Math.max(0, Math.min(1, currentVolume * maxVolumeScale));
    }
    clearPendingMvLoad();
    failedMvSrc = '';
    currentIndex = idx;
    isDragging = false;
    progressContainer?.classList.remove('is-dragging');
    wasPlayingBeforeSeek = false;
    seekTargetTime = 0;
    if (isAppInitialized && typeof clearPendingResume === 'function') {
        clearPendingResume();
    }
    currentLoadId++;
    const loadId = currentLoadId;

    audio.pause();
    if (audio.readyState > 0) {
        try { audio.currentTime = 0; } catch {}
    }

    if (isVideoMode() && videoContainer.style.display === 'block') {
        localVideo.pause();
        if (localVideo.readyState > 0) {
            try { localVideo.currentTime = 0; } catch {}
        }
        localVideo.style.opacity = '0';
    }

    updateProgressUI(0, playlist[idx].durationSec || 100);
    if (totalTimeEl) totalTimeEl.innerText = formatTime(playlist[idx].durationSec || 0);
    if (currentTimeEl) currentTimeEl.innerText = '0:00';

    currentSubtitles = {};
    if (karaokeRafId) {
        cancelAnimationFrame(karaokeRafId);
        karaokeRafId = null;
    }
    if (subRafId) {
        cancelAnimationFrame(subRafId);
        subRafId = null;
    }
    if (subNextCueTimer) {
        clearTimeout(subNextCueTimer);
        subNextCueTimer = null;
    }

    ['left', 'right'].forEach((side) => {
        const container = document.getElementById(`subtitle-container-${side}`);
        if (container) {
            container.innerHTML = '<div class="current-sub thin-font"></div><div class="next-sub thin-font"></div>';
            container.className = 'sub-text-container sub-mode-empty';
        }
        if (window.subState[side]) {
            clearTimeout(window.subState[side].timeout);
            window.subState[side] = { currentIdx: -1, nextIdx: -1, mode: 'sub-mode-empty', timeout: null, upcomingEl: null };
        }
    });

    const visiblePos = getFilteredPlaylistEntries().findIndex((entry) => entry.idx === idx);
    if (visiblePos >= 0) {
        if (visiblePos < plOffset) plOffset = visiblePos;
        else if (visiblePos >= plOffset + PL_LIMIT) plOffset = visiblePos - PL_LIMIT + 1;
    }

    const song = playlist[idx];
    applyMarquee(trackTitle, getDisplayTitle(song));
    applyMarquee(trackArtist, getDisplayArtist(song));
    updateLangButtonVisibility({ skipReload: true });

    if (song.musicFile) {
        audio.src = encodeRelativeAssetUrl(song.musicFile);
    } else {
        audio.removeAttribute('src');
        audio.load();
    }
    audio.defaultPlaybackRate = playbackRate;
    audio.playbackRate = playbackRate;
    if (coverImg && coverFallback) {
        if (song.coverImage) {
            coverImg.onerror = () => {
                coverImg.style.display = 'none';
                coverFallback.style.display = 'flex';
                if (coverBlur) coverBlur.style.backgroundImage = 'none';
            };
            coverImg.onload = () => {
                coverImg.style.display = 'block';
                coverFallback.style.display = 'none';
            };
            coverImg.src = encodeRelativeAssetUrl(song.coverImage);
            coverImg.style.display = 'block';
            coverFallback.style.display = 'none';
        } else {
            coverImg.onerror = null;
            coverImg.onload = null;
            coverImg.removeAttribute('src');
            coverImg.style.display = 'none';
            coverFallback.style.display = 'flex';
        }
    } else if (coverImg) {
        coverImg.src = song.coverImage ? encodeRelativeAssetUrl(song.coverImage) : '';
    }
    if (coverBlur) coverBlur.style.backgroundImage = song.coverImage ? sanitizeCssUrlValue(song.coverImage) : 'none';
    if (typeof updateMediaSessionMetadata === 'function') updateMediaSessionMetadata(song);

    const songMv = getEffectiveMvUrl(song);
    if (isVideoMode() && songMv) {
        localVideo.style.opacity = '0';
        let mvStatus = 'fail';
        await new Promise((resolve) => {
            let settled = false;
            let timer = null;
            const finish = (status = 'fail') => {
                if (!settled) {
                    settled = true;
                    mvStatus = status;
                    if (timer) {
                        clearTimeout(timer);
                        timer = null;
                    }
                    localVideo.onloadeddata = null;
                    localVideo.onerror = null;
                    mvLoadAbort = null;
                    resolve();
                }
            };
            mvLoadAbort = () => finish('abort');
            timer = setTimeout(() => finish('fail'), 5000);
            localVideo.onerror = () => finish('fail');
            const targetHref = new URL(encodeRelativeAssetUrl(songMv), location.href).href;
            if (localVideo.src !== targetHref || localVideo.error || localVideo.readyState < 2) {
                localVideo.onloadeddata = () => {
                    localVideo.defaultPlaybackRate = playbackRate;
                    localVideo.playbackRate = playbackRate;
                    finish('ok');
                };
                currentMvSrc = '';
                localVideo.src = encodeRelativeAssetUrl(songMv);
                localVideo.load();
            } else {
                localVideo.defaultPlaybackRate = playbackRate;
                localVideo.playbackRate = playbackRate;
                finish('ok');
            }
        });
        if (loadId !== currentLoadId) return false;
        if (mvStatus === 'ok') {
            currentMvSrc = songMv;
        } else if (mvStatus === 'fail') {
            failedMvSrc = songMv;
            localVideo.pause();
            localVideo.removeAttribute('src');
            localVideo.load();
            currentMvSrc = '';
        }
    }

    applyBackground();
    renderBgGrid();
    renderPlaylist();
    await updateSubtitlesData();
    if (loadId !== currentLoadId) return false;
    saveState();
    return true;
}

function getValidIndexes() {
    const indexes = playlist.reduce((acc, song, idx) => {
        if (song.selected) acc.push(idx);
        return acc;
    }, []);
    if (indexes.length === 0 && playlist.length > 0) {
        return [currentIndex >= 0 && currentIndex < playlist.length ? currentIndex : 0];
    }
    return indexes;
}

function playSong() {
    if (!audio || !audio.getAttribute('src')) {
        console.warn('Audio source unavailable');
        pauseSong();
        return;
    }
    if (audio.error) {
        try { audio.load(); } catch {}
        if (audio.error) {
            console.warn('Audio source in error state');
            pauseSong();
            return;
        }
    }
    audio.defaultPlaybackRate = playbackRate;
    audio.playbackRate = playbackRate;

    isPlaying = true;
    if (playBtn) playBtn.innerHTML = '<i class="fas fa-pause"></i>';
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'playing'; } catch {}
    }

    if (visCheckbox && visCheckbox.checked && !isVisualizerInitialized) {
        initVisualizer();
    }
    if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.resume().catch(() => {});
    }

    const playLoadId = currentLoadId;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
        playPromise.then(() => {
            if (currentLoadId === playLoadId && isPlaying) {
                syncVideoTime(audio.currentTime);
            }
        }).catch((err) => {
            if (!err || err.name !== 'AbortError') {
                recordAppError('media.audioPlay', err, null, 'warn');
            }
            if ((err && err.name === 'AbortError') || audio.error) return;
            if (currentLoadId === playLoadId && isPlaying) {
                pauseSong();
            }
        });
    } else {
        syncVideoTime(audio.currentTime);
    }

    if (isVisualizerInitialized && visContainer && visContainer.style.display !== 'none') {
        startVisualizerLoop();
    }

    refreshSubtitleScheduler();
    saveState();
}

function pauseSong() {
    isPlaying = false;
    wasPlayingBeforeSeek = false;
    if (playBtn) playBtn.innerHTML = '<i class="fas fa-play"></i>';
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'paused'; } catch {}
    }
    if (audio) audio.pause();

    if (isVideoMode() && videoContainer.style.display === 'block') {
        localVideo.pause();
    }

    if (audioCtx && audioCtx.state === 'running') {
        audioCtx.suspend().catch(() => {});
    }
    if (isVisualizerInitialized && visContainer && visContainer.style.display !== 'none' && !areAllUiPanelsClosed() && !isWallpaperPaused) {
        isVisDecaying = true;
        if (!visRafId) {
            visLastDrawTime = 0;
            visRafId = requestAnimationFrame(drawVisualizer);
        }
    } else {
        stopVisualizerLoop();
        if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    refreshSubtitleScheduler();
    saveState();
}

playBtn?.addEventListener('click', () => (isPlaying ? pauseSong() : playSong()));

/**
 * Shuffle selected playlist songs in-place while preserving current song index.
 * @param {string|null} avoidFirstKey - Optional song key to keep off index 0 when length > 1
 */
function shuffleSelectedSongs(avoidFirstKey = null) {
    const currentSong = playlist[currentIndex];
    const selected = playlist.filter((s) => s.selected);
    const unselected = playlist.filter((s) => !s.selected);
    for (let i = selected.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [selected[i], selected[j]] = [selected[j], selected[i]];
    }
    if (avoidFirstKey && selected.length > 1 && getSongKey(selected[0]) === avoidFirstKey) {
        const swapIdx = 1 + Math.floor(Math.random() * (selected.length - 1));
        [selected[0], selected[swapIdx]] = [selected[swapIdx], selected[0]];
    }
    playlist = [...selected, ...unselected];
    const nextIdx = currentSong ? playlist.indexOf(currentSong) : 0;
    currentIndex = nextIdx >= 0 ? nextIdx : 0;
    const visibleCurPos = getFilteredPlaylistEntries().findIndex((entry) => entry.idx === currentIndex);
    if (visibleCurPos >= 0 && (visibleCurPos < plOffset || visibleCurPos >= plOffset + PL_LIMIT)) {
        plOffset = Math.max(0, visibleCurPos - Math.floor(PL_LIMIT / 2));
    }
}

/**
 * Restore the base playlist ordering loaded from data.json while preserving currentIndex.
 */
function restoreBasePlaylistOrder() {
    if (!basePlaylistOrder.length) return;
    const currentSong = playlist[currentIndex];
    playlist.sort((a, b) => {
        const idxA = basePlaylistOrder.indexOf(getSongKey(a));
        const idxB = basePlaylistOrder.indexOf(getSongKey(b));
        return (idxA === -1 ? Number.MAX_SAFE_INTEGER : idxA) - (idxB === -1 ? Number.MAX_SAFE_INTEGER : idxB);
    });
    const nextIdx = currentSong ? playlist.indexOf(currentSong) : 0;
    currentIndex = nextIdx >= 0 ? nextIdx : 0;
    const visibleCurPos = getFilteredPlaylistEntries().findIndex((entry) => entry.idx === currentIndex);
    if (visibleCurPos >= 0 && (visibleCurPos < plOffset || visibleCurPos >= plOffset + PL_LIMIT)) {
        plOffset = Math.max(0, visibleCurPos - Math.floor(PL_LIMIT / 2));
    }
}

function updateShuffleBtnUI() {
    if (!shuffleBtn) return;
    shuffleBtn.classList.toggle('active-mode', isShuffle);
    shuffleBtn.setAttribute('aria-pressed', String(isShuffle));
    shuffleBtn.title = isShuffle ? t('shuffleOn', 'Shuffle: On') : t('shuffleOff', 'Shuffle: Off');
}

async function nextSong() {
    let valid = getValidIndexes();
    if (!valid.length) return;
    const pos = valid.indexOf(currentIndex);
    if (pos === -1) {
        const nextAfter = valid.find((i) => i > currentIndex);
        if (nextAfter !== undefined) {
            currentIndex = nextAfter;
        } else if (isShuffle && valid.length > 1) {
            shuffleSelectedSongs(getSongKey(playlist[currentIndex]));
            renderPlaylist();
            saveState();
            valid = getValidIndexes();
            currentIndex = valid[0];
        } else {
            currentIndex = valid[0];
        }
    } else if (isShuffle && valid.length > 1 && pos === valid.length - 1) {
        shuffleSelectedSongs(getSongKey(playlist[currentIndex]));
        renderPlaylist();
        saveState();
        valid = getValidIndexes();
        currentIndex = valid[0];
    } else {
        currentIndex = valid[(pos + 1) % valid.length];
    }
    const targetSongKey = getSongKey(playlist[currentIndex]);
    const loaded = await loadSong(currentIndex);
    if (!loaded) return;
    if (getSongKey(playlist[currentIndex]) === targetSongKey && !isWallpaperPaused) {
        playSong();
    } else if (isPlaying) {
        if (isWallpaperPaused) resumeOnWallpaperUnpause = true;
        pauseSong();
    }
}

async function prevSong() {
    const valid = getValidIndexes();
    if (!valid.length) return;
    const pos = valid.indexOf(currentIndex);
    if (pos === -1) {
        const prevBefore = [...valid].reverse().find((i) => i < currentIndex);
        currentIndex = prevBefore !== undefined ? prevBefore : valid[valid.length - 1];
    } else {
        currentIndex = valid[(pos - 1 + valid.length) % valid.length];
    }
    const targetSongKey = getSongKey(playlist[currentIndex]);
    const loaded = await loadSong(currentIndex);
    if (!loaded) return;
    if (getSongKey(playlist[currentIndex]) === targetSongKey && !isWallpaperPaused) {
        playSong();
    } else if (isPlaying) {
        if (isWallpaperPaused) resumeOnWallpaperUnpause = true;
        pauseSong();
    }
}

const PREV_RESTART_THRESHOLD_SEC = 3;

function getStableDurationSec() {
    const live = (audio && Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : 0;
    const known = Number(playlist[currentIndex]?.durationSec);
    if (Number.isFinite(known) && known > 0 && (live === 0 || Math.abs(live - known) <= 2)) {
        return known;
    }
    return live;
}

function restartCurrentSong() {
    if (!audio) return;
    try { audio.currentTime = 0; } catch {}
    const dur = getStableDurationSec();
    updateProgressUI(0, dur);
    syncSubtitles(0, true);
    applyKaraokeFrame(0);
    if (isVideoMode()) {
        syncVideoTime(0, { forceSeek: true });
    }
    refreshSubtitleScheduler();
    scheduleNextSubtitleCue(0);
}

function handlePrevAction() {
    const curTime = (audio && Number.isFinite(audio.currentTime)) ? audio.currentTime : 0;
    if (curTime > PREV_RESTART_THRESHOLD_SEC) {
        restartCurrentSong();
        return;
    }
    doTransition(prevSong);
}

nextBtn?.addEventListener('click', () => doTransition(nextSong));
prevBtn?.addEventListener('click', () => handlePrevAction());

audio.addEventListener('ended', () => {
    if (repeatMode === 2) {
        restartCurrentSong();
        if (!isWallpaperPaused) {
            playSong();
        } else if (isPlaying) {
            resumeOnWallpaperUnpause = true;
            pauseSong();
        }
    } else {
        doTransition(nextSong);
    }
});

let consecutiveAudioErrors = 0;

audio.addEventListener('playing', () => {
    consecutiveAudioErrors = 0;
});

audio.addEventListener('loadedmetadata', () => {
    const dur = getStableDurationSec();
    if (dur > 0 && totalTimeEl) totalTimeEl.innerText = formatTime(dur);
    const active = playlist[currentIndex];
    if (active && (!Number.isFinite(active.durationSec) || active.durationSec <= 0) && Number.isFinite(audio.duration) && audio.duration > 0) {
        active.durationSec = audio.duration;
        const masterHit = allMasterSongs.find((m) => getSongKey(m) === getSongKey(active));
        if (masterHit) masterHit.durationSec = audio.duration;
        const durKey = active.rawMusicFile || active.musicFile;
        if (durKey && !String(durKey).startsWith('blob:')) {
            const cache = getDurationCache();
            cache[durKey] = audio.duration;
            saveDurationCache(cache);
        }
        if (typeof renderPlaylist === 'function') renderPlaylist();
    }
});

audio.addEventListener('durationchange', () => {
    const dur = getStableDurationSec();
    if (dur > 0 && totalTimeEl) totalTimeEl.innerText = formatTime(dur);
});

audio?.addEventListener('error', () => {
    if (!audio.getAttribute('src')) return;
    const code = audio.error ? audio.error.code : 0;
    recordAppError('media.audioError', `Audio media error code ${code}`, { code }, 'warn');
    if (typeof clearPendingResume === 'function') clearPendingResume();
    const valid = getValidIndexes();
    if (isPlaying && valid.length > 1 && consecutiveAudioErrors < Math.min(3, valid.length - 1)) {
        consecutiveAudioErrors++;
        doTransition(nextSong);
        return;
    }
    consecutiveAudioErrors = 0;
    if (isPlaying) {
        pauseSong();
    } else if (playBtn) {
        playBtn.innerHTML = '<i class="fas fa-play"></i>';
    }
});

localVideo?.addEventListener('error', () => {
    if (!localVideo.getAttribute('src')) return;
    if (typeof mvLoadAbort === 'function') return;
    const failedSrc = getEffectiveMvUrl(playlist[currentIndex]) || currentMvSrc || '';
    if (failedSrc) failedMvSrc = failedSrc;
    localVideo.pause();
    localVideo.removeAttribute('src');
    try { localVideo.load(); } catch {}
    currentMvSrc = '';
    if (typeof applyBackground === 'function') applyBackground();
});

shuffleBtn?.addEventListener('click', () => {
    isShuffle = !isShuffle;
    if (isShuffle) {
        shuffleSelectedSongs();
    } else {
        restoreBasePlaylistOrder();
    }
    renderPlaylist();
    updateShuffleBtnUI();
    saveState();
});

function updateRepeatBtnUI() {
    if (!repeatBtn) return;
    repeatBtn.classList.add('active-mode');
    repeatBtn.title = repeatMode === 1 ? t('repeatAllTitle', 'Repeat All') : t('repeatOneTitle', 'Repeat One');
    repeatBtn.innerHTML = repeatMode === 1
        ? '<i class="fas fa-redo"></i>'
        : '<i class="fas fa-redo" style="position:relative;"><span style="position:absolute;font-size:1.2vh;top:30%;left:35%;">1</span></i>';
}

repeatBtn?.addEventListener('click', () => {
    repeatMode = repeatMode === 1 ? 2 : 1;
    updateRepeatBtnUI();
    saveState();
});

/* ==========================================================================
   Progress Bar & Volume Controls
   ========================================================================== */
function updateProgressUI(currentSec, totalSec) {
    const pct = totalSec > 0 ? Math.min(100, Math.max(0, (currentSec / totalSec) * 100)) : 0;
    const shownSec = totalSec > 0 ? Math.min(currentSec, totalSec) : currentSec;
    if (progressBar) progressBar.style.width = `${pct}%`;
    if (progressThumb) progressThumb.style.left = `${pct}%`;
    if (currentTimeEl) currentTimeEl.innerText = formatTime(shownSec);
}

function syncVideoTime(currentSec, { forceSeek = false } = {}) {
    if (!isVideoMode()) return;
    if (!localVideo || localVideo.error) return;
    const activeSong = playlist[currentIndex];
    if (!activeSong || !activeSong.mv || currentMvSrc !== activeSong.mv) return;
    const keepForRepeatOne = repeatMode === 2 && Number.isFinite(audio.duration) && Number.isFinite(localVideo.duration) && Math.abs(audio.duration - localVideo.duration) <= 0.5;
    if (!isNaN(localVideo.duration) && currentSec >= localVideo.duration && !keepForRepeatOne) {
        localVideo.style.opacity = '0';
        if (!localVideo.paused) localVideo.pause();
        if (videoContainer && videoContainer.style.display === 'block') {
            videoContainer.style.display = 'none';
            if (bgMode === 'song_mv_small') {
                if (bgOverlayEl) bgOverlayEl.classList.remove('glass-mode');
                syncClockSoloState();
            } else if (bgMode === 'song_mv_full') {
                setBgImage(getCurrentImageUrl());
            }
        }
        return;
    }
    if (videoContainer && videoContainer.style.display !== 'block' && localVideo.readyState >= 2) {
        videoContainer.style.display = 'block';
        videoContainer.className = bgMode === 'song_mv_small' ? 'mv-small' : 'mv-full';
        if (bgMode === 'song_mv_small') {
            if (bgOverlayEl) bgOverlayEl.classList.add('glass-mode');
        } else if (bgMode === 'song_mv_full') {
            bgLayer1.classList.remove('active', 'underlay');
            bgLayer2.classList.remove('active', 'underlay');
            if (bgOverlayEl) bgOverlayEl.classList.remove('glass-mode');
        }
        updateFilters();
        syncMvSize();
        syncClockSoloState();
    }
    if (!videoContainer || videoContainer.style.display !== 'block') return;
    localVideo.defaultPlaybackRate = playbackRate;
    if (localVideo.playbackRate !== playbackRate) localVideo.playbackRate = playbackRate;
    if (forceSeek || (!localVideo.seeking && Math.abs(localVideo.currentTime - currentSec) > 0.45)) {
        try { localVideo.currentTime = currentSec; } catch {}
    }
    if (isWallpaperPaused) {
        if (!localVideo.paused) localVideo.pause();
    } else if (localVideo.paused && (forceSeek || !localVideo.ended) && isPlaying && !audio.paused) {
        localVideo.play().catch((err) => console.error(err));
    }
    if (localVideo.readyState >= 2) {
        localVideo.style.opacity = '1';
    }
}

audio.addEventListener('timeupdate', () => {
    if (isDragging) return;
    const { currentTime } = audio;
    const duration = getStableDurationSec();
    if (duration > 0) {
        updateProgressUI(currentTime, duration);
        if (totalTimeEl) totalTimeEl.innerText = formatTime(duration);
    } else if (currentTimeEl) {
        currentTimeEl.innerText = formatTime(currentTime);
    }
    if (isPlaying) {
        syncVideoTime(currentTime);
        const nowTs = Date.now();
        if (nowTs - lastResumeSaveTs > 5000) {
            lastResumeSaveTs = nowTs;
            saveState();
        }
        if (performanceMode !== 'power' && isSubtitleVisible) {
            const liveT = getLiveKaraokeTimeSec();
            syncSubtitles(liveT, false);
            scheduleNextSubtitleCue(liveT);
        }
    }
});

let pendingResumeCleanup = null;
let resumeOnWallpaperUnpause = false;

function clearPendingResume() {
    pendingResume = null;
    if (typeof pendingResumeCleanup === 'function') {
        const fn = pendingResumeCleanup;
        pendingResumeCleanup = null;
        fn();
    }
}

function applyPendingResume() {
    if (!pendingResume) return;
    const { time, play } = pendingResume;
    if (!audio || !audio.getAttribute('src')) {
        clearPendingResume();
        return;
    }
    if (typeof pendingResumeCleanup === 'function') {
        pendingResumeCleanup();
        pendingResumeCleanup = null;
    }
    const finish = () => {
        clearPendingResume();
        const dur = getStableDurationSec();
        if (time > 0 && dur > 0 && time < dur - 1) {
            try { audio.currentTime = time; } catch {}
            updateProgressUI(time, dur);
            if (currentTimeEl) currentTimeEl.innerText = formatTime(time);
            syncSubtitles(time, true);
            applyKaraokeFrame(time);
            syncVideoTime(time);
        }
        if (play) {
            if (!isWallpaperPaused) playSong();
            else resumeOnWallpaperUnpause = true;
        }
    };
    if (audio.readyState > 0) {
        finish();
    } else {
        const onErr = () => clearPendingResume();
        pendingResumeCleanup = () => {
            audio.removeEventListener('loadedmetadata', finish);
            audio.removeEventListener('error', onErr);
        };
        audio.addEventListener('loadedmetadata', finish, { once: true });
        audio.addEventListener('error', onErr, { once: true });
    }
}

let wasPlayingBeforeSeek = false;
let seekTargetTime = 0;

function updateProgressHoverPreview(e) {
    if (!progressContainer) return;
    const rect = progressContainer.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.min(Math.max(0, (e.clientX - rect.left) / rect.width), 1) : 0;
    const pct = ratio * 100;
    if (progressHoverFill) progressHoverFill.style.width = `${pct.toFixed(1)}%`;
    if (progressHoverTooltip) {
        const clampedPct = Math.min(92, Math.max(8, pct));
        progressHoverTooltip.style.left = `${clampedPct.toFixed(1)}%`;
        const dur = getStableDurationSec();
        progressHoverTooltip.textContent = formatTime(ratio * dur);
    }
}

function updateProgressFromPointer(e) {
    if (!progressContainer) return;
    const rect = progressContainer.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.min(Math.max(0, (e.clientX - rect.left) / rect.width), 0.995) : 0;
    if (progressBar) progressBar.style.width = `${ratio * 100}%`;
    if (progressThumb) progressThumb.style.left = `${ratio * 100}%`;
    updateProgressHoverPreview(e);

    const stableDur = getStableDurationSec();
    if (stableDur > 0 && audio && audio.readyState > 0) {
        seekTargetTime = ratio * stableDur;
        if (currentTimeEl) currentTimeEl.innerText = formatTime(seekTargetTime);
        try { audio.currentTime = seekTargetTime; } catch {}
        syncSubtitles(seekTargetTime, true);
        syncVideoTime(seekTargetTime, { forceSeek: true });
    }
}

function endProgressDrag() {
    if (!isDragging) return;
    isDragging = false;
    progressContainer?.classList.remove('is-dragging');
    const shouldResume = wasPlayingBeforeSeek;
    const hasDuration = getStableDurationSec() > 0 && audio && audio.readyState > 0;
    if (hasDuration && Number.isFinite(seekTargetTime)) {
        try { audio.currentTime = seekTargetTime; } catch {}
        syncSubtitles(audio.currentTime, true);
        applyKaraokeFrame(audio.currentTime);
        syncVideoTime(audio.currentTime, { forceSeek: true });
    } else {
        updateProgressUI(0, playlist[currentIndex]?.durationSec || 100);
    }
    refreshSubtitleScheduler();
    scheduleNextSubtitleCue(audio.currentTime);

    wasPlayingBeforeSeek = false;
    seekTargetTime = 0;
    if (shouldResume && !isWallpaperPaused) {
        playSong();
    } else if (shouldResume && isWallpaperPaused) {
        resumeOnWallpaperUnpause = true;
        if (isPlaying) pauseSong();
    }
}

function endVolumeDrag() {
    if (!isVolumeDragging) return;
    isVolumeDragging = false;
    volumeContainer?.classList.remove('is-dragging');
    saveState();
}

function endActiveBarDrags() {
    endProgressDrag();
    endVolumeDrag();
}

progressContainer?.addEventListener('mouseenter', updateProgressHoverPreview);
progressContainer?.addEventListener('mousemove', updateProgressHoverPreview);

progressContainer?.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    progressContainer.classList.add('is-dragging');
    seekTargetTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    wasPlayingBeforeSeek = isPlaying && !audio.paused;
    if (wasPlayingBeforeSeek) {
        audio.pause();
        if (isVideoMode() && videoContainer.style.display === 'block') {
            localVideo.pause();
        }
    }
    updateProgressFromPointer(e);
});

window.addEventListener('mousemove', (e) => {
    if (isDragging) updateProgressFromPointer(e);
    if (isVolumeDragging) updateVolumeFromEvent(e);
});

window.addEventListener('mouseup', endActiveBarDrags);
window.addEventListener('blur', endActiveBarDrags);
window.addEventListener('contextmenu', endActiveBarDrags);
document.addEventListener('visibilitychange', () => {
    if (document.hidden) endActiveBarDrags();
});

let volumeFadeRafId = null;

function cancelVolumeFade() {
    if (volumeFadeRafId) {
        cancelAnimationFrame(volumeFadeRafId);
        volumeFadeRafId = null;
    }
}

function rampAudioVolume(targetVol, durationMs = 280, onComplete = null) {
    cancelVolumeFade();
    if (!audio) {
        if (onComplete) onComplete();
        return;
    }
    const startVol = audio.volume;
    const diff = targetVol - startVol;
    if (Math.abs(diff) < 0.005 || durationMs <= 0) {
        audio.volume = targetVol;
        if (onComplete) onComplete();
        return;
    }
    const startTime = performance.now();
    function step(now) {
        const elapsed = now - startTime;
        const progress = Math.min(elapsed / durationMs, 1);
        const ease = progress < 0.5
            ? 2 * progress * progress
            : 1 - Math.pow(-2 * progress + 2, 2) / 2;
        audio.volume = Math.max(0, Math.min(1, startVol + diff * ease));
        if (progress < 1) {
            volumeFadeRafId = requestAnimationFrame(step);
        } else {
            audio.volume = targetVol;
            volumeFadeRafId = null;
            if (onComplete) onComplete();
        }
    }
    volumeFadeRafId = requestAnimationFrame(step);
}

function updateVolumeUI(vol) {
    if (volumeBar) volumeBar.style.width = `${vol * 100}%`;
    if (volumeThumb) volumeThumb.style.left = `${vol * 100}%`;
    if (!muteIcon) return;
    muteIcon.className = 'control-btn fas';
    if (isMuted || vol === 0) muteIcon.classList.add('fa-volume-mute');
    else if (vol < 0.5) muteIcon.classList.add('fa-volume-down');
    else muteIcon.classList.add('fa-volume-up');
    muteIcon.setAttribute('aria-pressed', String(isMuted || vol === 0));
}

function updateVolumeFromEvent(e) {
    if (!volumeContainer) return;
    cancelVolumeFade();
    const rect = volumeContainer.getBoundingClientRect();
    const vol = rect.width > 0 ? Math.max(0, Math.min((e.clientX - rect.left) / rect.width, 1)) : 0;
    if (isMuted && vol > 0) isMuted = false;
    currentVolume = vol;
    cancelVolumeFade();
    if (audio) {
        audio.volume = isMuted ? 0 : Math.max(0, Math.min(1, currentVolume * maxVolumeScale));
    }
    updateVolumeUI(currentVolume);
}

volumeContainer?.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isVolumeDragging = true;
    volumeContainer.classList.add('is-dragging');
    updateVolumeFromEvent(e);
});

muteIcon?.addEventListener('click', () => {
    if (isMuted && currentVolume <= 0) {
        currentVolume = 0.5;
        isMuted = false;
    } else if (!isMuted && currentVolume <= 0) {
        currentVolume = 0.5;
    } else {
        isMuted = !isMuted;
    }
    updateVolumeUI(currentVolume);
    if (isMuted) {
        rampAudioVolume(0, 280);
    } else {
        const targetVol = currentVolume * maxVolumeScale;
        if (audio.volume === 0 || audio.volume < targetVol * 0.05) {
            audio.volume = 0;
        }
        rampAudioVolume(targetVol, 280);
    }
    saveState();
});

muteIcon?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        muteIcon.click();
    }
});

/* ==========================================================================
   Layout Positioning & Small MV Geometry (Zero 1Hz Layout Thrashing)
   ========================================================================== */
function updateLayoutPosition() {
    if (appWrapper) {
        appWrapper.style.transform = `translate(${globalXOffset}vh, ${-globalYOffset}vh)`;
    }
    if (mainContainer) {
        mainContainer.style.setProperty('--base-margin-x', `${LAYOUT_BASE_MARGIN_VH}vh`);
        mainContainer.style.setProperty('--base-margin-y', `${LAYOUT_BASE_MARGIN_VH}vh`);
        mainContainer.style.setProperty('--offset-x', `${layoutXOffset}vh`);
        mainContainer.style.setProperty('--offset-y', `${layoutYOffset}vh`);
        mainContainer.style.setProperty('--settings-bottom', `${isCenterY ? 9 : Math.max(0, LAYOUT_BASE_MARGIN_VH + layoutYOffset)}vh`);
        if (isCenterY) {
            mainContainer.style.justifyContent = 'center';
            mainContainer.style.bottom = '0vh';
        } else {
            mainContainer.style.justifyContent = 'flex-end';
            mainContainer.style.bottom = '';
        }
        document.body.classList.toggle('mirror-mode', isMirrored);
    }
    syncClockSoloState();
    syncMvSize();
}

function getUntransformedPlayerRect(appRect, clockRect) {
    if (!playerWidget || isPlayerFolded) return clockRect;
    // Direct offset calculation avoids creating/destroying temporary DOM nodes
    const left = (mainContainer ? mainContainer.offsetLeft : 0) + playerWidget.offsetLeft + appRect.left;
    const top = (mainContainer ? mainContainer.offsetTop : 0) + playerWidget.offsetTop + appRect.top;
    return {
        top,
        left,
        width: playerWidget.offsetWidth || clockRect.width,
        height: playerWidget.offsetHeight || clockRect.height
    };
}

function getUntransformedSubRect(appRect) {
    if (!subtitleWidget || subtitleWidget.offsetWidth <= 0) return null;
    let left = 0;
    let top = 0;
    let cur = subtitleWidget;
    while (cur && cur !== appWrapper) {
        left += cur.offsetLeft || 0;
        top += cur.offsetTop || 0;
        cur = cur.offsetParent;
    }
    if (cur === appWrapper) {
        return {
            left,
            top,
            width: subtitleWidget.offsetWidth,
            height: subtitleWidget.offsetHeight
        };
    }
    const rect = subtitleWidget.getBoundingClientRect();
    let tx = 0;
    let ty = 0;
    const tr = window.getComputedStyle(subtitleWidget).transform;
    if (tr && tr !== 'none') {
        try {
            const m = new DOMMatrix(tr);
            tx = m.m41 || 0;
            ty = m.m42 || 0;
        } catch {}
    }
    return {
        left: rect.left - appRect.left - tx,
        top: rect.top - appRect.top - ty,
        width: rect.width,
        height: rect.height
    };
}

function syncMvSize() {
    if (!clockWidget || !appWrapper || !visContainer) return;

    const clockRect = (typeof isClockSoloMode === 'function' && !isClockSoloMode() && typeof getDockedClockRect === 'function')
        ? (getDockedClockRect() || clockWidget.getBoundingClientRect())
        : clockWidget.getBoundingClientRect();
    const appRect = appWrapper.getBoundingClientRect();
    const vh = window.innerHeight / 100;
    const vw = window.innerWidth / 100;
    const targetRect = getUntransformedPlayerRect(appRect, clockRect);

    const visH = 12 * vh;
    const padX = 2.2 * vh;
    const visW = Math.max(0, targetRect.width - padX * 2);
    const visGap = 0.2 * vh;
    const visTop = (targetRect.top - appRect.top) - visH + visGap;
    const visLeft = (targetRect.left - appRect.left) + padX;

    Object.assign(visContainer.style, {
        top: `${visTop}px`,
        left: `${visLeft}px`,
        width: `${visW}px`,
        height: `${visH}px`,
        bottom: 'auto',
        right: 'auto'
    });

    if (isVisualizerInitialized && canvas && (canvas.width !== Math.round(visW) || canvas.height !== Math.round(visH))) {
        canvas.width = Math.max(1, Math.round(visW));
        canvas.height = Math.max(1, Math.round(visH));
    }

    if (bgMode === 'song_mv_small' && videoContainer.style.display === 'block') {
        const subLocalRect = getUntransformedSubRect(appRect);
        const centerX = subLocalRect
            ? (subLocalRect.left + subLocalRect.width / 2)
            : (mainContainer
                ? (mainContainer.offsetLeft + mainContainer.offsetWidth / 2)
                : window.innerWidth / 2);

        const ratio = window.innerWidth / window.innerHeight;
        const baseRatio = 16 / 9;
        const playerBoxH = (playerWidget && playerWidget.offsetHeight > 40)
            ? playerWidget.offsetHeight
            : (58 * vh);
        let maxBoxH = playerBoxH * smallMvSizeMult;
        if (ratio < baseRatio) {
            maxBoxH *= ratio / baseRatio;
        }
        if (!isCenterY && subLocalRect) {
            maxBoxH = Math.min(maxBoxH, Math.max(40, subLocalRect.top - 4 * vh));
        } else if (isCenterY) {
            const availH = (isSubtitleVisible && subLocalRect)
                ? (subLocalRect.top - 3 * vh)
                : (window.innerHeight - 2 * vh);
            maxBoxH = Math.min(maxBoxH, Math.max(40, availH));
        }
        let maxBoxW = maxBoxH * (16 / 9);
        if (subLocalRect && subLocalRect.width > 40 && maxBoxW > subLocalRect.width) {
            maxBoxW = subLocalRect.width;
        }
        const rawVidAspect = (localVideo && localVideo.videoWidth > 0 && localVideo.videoHeight > 0)
            ? (localVideo.videoWidth / localVideo.videoHeight)
            : (16 / 9);
        const vidAspect = Math.max(9 / 16, Math.min(21 / 9, rawVidAspect));
        let mvPxH = maxBoxH;
        let mvPxW = mvPxH * vidAspect;
        if (mvPxW > maxBoxW) {
            mvPxW = maxBoxW;
            mvPxH = mvPxW / vidAspect;
        }
        let mvPxTop = isCenterY
            ? ((window.innerHeight - mvPxH) / 2)
            : (subLocalRect
                ? (subLocalRect.top - mvPxH - 3 * vh)
                : ((100 - LAYOUT_BASE_MARGIN_VH - layoutYOffset - 15.1 - 3) * vh - mvPxH)
            );
        if (isCenterY && isSubtitleVisible && subLocalRect && (mvPxTop + mvPxH) > (subLocalRect.top - 2 * vh)) {
            mvPxTop = Math.max(8, subLocalRect.top - mvPxH - 2 * vh);
        }
        mvPxTop -= smallMvYOffset * vh;
        const mvPxLeft = (centerX - mvPxW / 2) + smallMvXOffset * vh;

        if (localVideo) localVideo.style.objectPosition = 'center';
        Object.assign(videoContainer.style, {
            top: `${mvPxTop}px`,
            height: `${mvPxH}px`,
            width: `${mvPxW}px`,
            left: `${mvPxLeft}px`,
            transform: 'none'
        });
    } else {
        Object.assign(videoContainer.style, { top: '50%', left: '50%' });
        applyBgPosition();
    }
}

window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        syncClockSoloState();
        syncMvSize();
        const curSong = playlist[currentIndex];
        if (curSong) {
            applyMarquee(trackTitle, getDisplayTitle(curSong));
            applyMarquee(trackArtist, getDisplayArtist(curSong));
        }
        if (typeof resetRubyKaraokeMeasurements === 'function') resetRubyKaraokeMeasurements();
        if (typeof queueKaraokeApply === 'function') queueKaraokeApply();
    }, 150);
});

playerWidget?.addEventListener('transitionend', (e) => {
    if (e.propertyName === 'transform') syncMvSize();
});
clockWidget?.addEventListener('transitionend', (e) => {
    if (e.propertyName === 'transform') syncMvSize();
});
localVideo?.addEventListener('loadedmetadata', () => syncMvSize());
localVideo?.addEventListener('resize', () => syncMvSize());

/* ==========================================================================
   Settings Panel Controls (Offsets, Filters, Radiogroup, Fold)
   ========================================================================== */
function makeOffsetControl(downBtn, upBtn, displayEl, getter, setter, { step = 1, onUpdate, minVal, maxVal } = {}) {
    const adjust = (dir) => {
        let next = getter() + dir * step;
        if (minVal !== undefined) next = Math.max(minVal, next);
        if (maxVal !== undefined) next = Math.min(maxVal, next);
        setter(next);
        if (displayEl) {
            displayEl.innerText = (typeof next === 'number' && !Number.isInteger(next))
                ? `${next.toFixed(2)}x`
                : next;
        }
        if (onUpdate) onUpdate();
        saveState();
    };
    downBtn?.addEventListener('click', () => adjust(-1));
    upBtn?.addEventListener('click', () => adjust(1));
}

function addResetOnClick(el, resetFn) {
    if (!el) return;
    el.style.cursor = 'pointer';
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    if (!el.getAttribute('title')) el.setAttribute('title', 'Click to reset to default');
    el.addEventListener('click', () => {
        resetFn();
        saveState();
    });
    el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            resetFn();
            saveState();
        }
    });
}

function makeBgFilterControl(downId, upId, displayId, getter, setter, minVal, maxVal, defVal) {
    const downEl = document.getElementById(downId);
    const upEl = document.getElementById(upId);
    const displayEl = document.getElementById(displayId);
    if (!downEl || !upEl || !displayEl) return;

    displayEl.innerText = getter();
    downEl.addEventListener('click', () => {
        setter(Math.max(minVal, getter() - 1));
        displayEl.innerText = getter();
        updateFilters();
        saveState();
    });
    upEl.addEventListener('click', () => {
        setter(Math.min(maxVal, getter() + 1));
        displayEl.innerText = getter();
        updateFilters();
        saveState();
    });
    addResetOnClick(displayEl, () => {
        setter(defVal);
        displayEl.innerText = getter();
        updateFilters();
    });
}

centerYCheckbox?.addEventListener('change', (e) => {
    isCenterY = e.target.checked;
    updateLayoutPosition();
    saveState();
});

layoutYDownBtn?.addEventListener('click', () => {
    if (isCenterY) {
        isCenterY = false;
        if (centerYCheckbox) centerYCheckbox.checked = false;
    }
    layoutYOffset = clampNum(layoutYOffset - 1, -50, 50, layoutYOffset);
    if (layoutYDisplay) layoutYDisplay.innerText = layoutYOffset;
    updateLayoutPosition();
    saveState();
});

layoutYUpBtn?.addEventListener('click', () => {
    if (isCenterY) {
        isCenterY = false;
        if (centerYCheckbox) centerYCheckbox.checked = false;
    }
    layoutYOffset = clampNum(layoutYOffset + 1, -50, 50, layoutYOffset);
    if (layoutYDisplay) layoutYDisplay.innerText = layoutYOffset;
    updateLayoutPosition();
    saveState();
});

layoutXDownBtn?.addEventListener('click', () => {
    layoutXOffset = clampNum(layoutXOffset + (isMirrored ? 1 : -1), -50, 50, layoutXOffset);
    if (layoutXDisplay) layoutXDisplay.innerText = layoutXOffset;
    updateLayoutPosition();
    saveState();
});

layoutXUpBtn?.addEventListener('click', () => {
    layoutXOffset = clampNum(layoutXOffset + (isMirrored ? -1 : 1), -50, 50, layoutXOffset);
    if (layoutXDisplay) layoutXDisplay.innerText = layoutXOffset;
    updateLayoutPosition();
    saveState();
});

makeOffsetControl(globalYDownBtn, globalYUpBtn, globalYDisplay, () => globalYOffset, (v) => { globalYOffset = v; }, { onUpdate: updateLayoutPosition, minVal: -100, maxVal: 100 });
makeOffsetControl(globalXDownBtn, globalXUpBtn, globalXDisplay, () => globalXOffset, (v) => { globalXOffset = v; }, { onUpdate: updateLayoutPosition, minVal: -100, maxVal: 100 });
makeOffsetControl(mvYDownBtn, mvYUpBtn, mvYDisplay, () => smallMvYOffset, (v) => { smallMvYOffset = v; }, { onUpdate: syncMvSize, minVal: -100, maxVal: 100 });
makeOffsetControl(mvXDownBtn, mvXUpBtn, mvXDisplay, () => smallMvXOffset, (v) => { smallMvXOffset = v; }, { onUpdate: syncMvSize, minVal: -100, maxVal: 100 });

bgSizeDownBtn?.addEventListener('click', () => {
    const minSize = isBgMouseAnim ? 105 : 100;
    bgSizeValue = Math.max(minSize, bgSizeValue - 5);
    if (bgSizeDisplay) bgSizeDisplay.innerText = `${(bgSizeValue / 100).toFixed(2)}X`;
    applyBgPosition();
    saveState();
});

bgSizeUpBtn?.addEventListener('click', () => {
    bgSizeValue = Math.min(300, bgSizeValue + 5);
    if (bgSizeDisplay) bgSizeDisplay.innerText = `${(bgSizeValue / 100).toFixed(2)}X`;
    applyBgPosition();
    saveState();
});

bgXDownBtn?.addEventListener('click', () => {
    bgXOffset = Math.min(100, bgXOffset + 1);
    if (bgXDisplay) bgXDisplay.innerText = String(50 - bgXOffset);
    applyBgPosition();
    saveState();
});

bgXUpBtn?.addEventListener('click', () => {
    bgXOffset = Math.max(0, bgXOffset - 1);
    if (bgXDisplay) bgXDisplay.innerText = String(50 - bgXOffset);
    applyBgPosition();
    saveState();
});

bgYDownBtn?.addEventListener('click', () => {
    bgYOffset = Math.max(0, bgYOffset - 1);
    if (bgYDisplay) bgYDisplay.innerText = String(bgYOffset - 50);
    applyBgPosition();
    saveState();
});

bgYUpBtn?.addEventListener('click', () => {
    bgYOffset = Math.min(100, bgYOffset + 1);
    if (bgYDisplay) bgYDisplay.innerText = String(bgYOffset - 50);
    applyBgPosition();
    saveState();
});

mvSizeDownBtn?.addEventListener('click', () => {
    smallMvSizeMult = Math.max(0.3, Number((smallMvSizeMult - 0.05).toFixed(2)));
    if (mvSizeDisplay) mvSizeDisplay.innerText = `${smallMvSizeMult.toFixed(2)}x`;
    syncMvSize();
    saveState();
});

mvSizeUpBtn?.addEventListener('click', () => {
    smallMvSizeMult = Math.min(2, Number((smallMvSizeMult + 0.05).toFixed(2)));
    if (mvSizeDisplay) mvSizeDisplay.innerText = `${smallMvSizeMult.toFixed(2)}x`;
    syncMvSize();
    saveState();
});

chkBgMouseAnim?.addEventListener('change', (e) => {
    isBgMouseAnim = e.target.checked;
    if (isBgMouseAnim && bgSizeValue < 105) {
        bgSizeValue = 105;
        if (bgSizeDisplay) bgSizeDisplay.innerText = `${(bgSizeValue / 100).toFixed(2)}X`;
    }
    if (!isBgMouseAnim) {
        targetBgAnimX = 0;
        targetBgAnimY = 0;
    }
    ensureParallaxLoop();
    applyBgPosition();
    saveState();
});

addResetOnClick(layoutYDisplay, () => {
    layoutYOffset = 0;
    if (isCenterY) {
        isCenterY = false;
        if (centerYCheckbox) centerYCheckbox.checked = false;
    }
    if (layoutYDisplay) layoutYDisplay.innerText = layoutYOffset;
    updateLayoutPosition();
});
addResetOnClick(layoutXDisplay, () => {
    layoutXOffset = 0;
    if (layoutXDisplay) layoutXDisplay.innerText = layoutXOffset;
    updateLayoutPosition();
});
addResetOnClick(globalYDisplay, () => {
    globalYOffset = 0;
    if (globalYDisplay) globalYDisplay.innerText = globalYOffset;
    updateLayoutPosition();
});
addResetOnClick(globalXDisplay, () => {
    globalXOffset = 0;
    if (globalXDisplay) globalXDisplay.innerText = globalXOffset;
    updateLayoutPosition();
});
addResetOnClick(mvSizeDisplay, () => {
    smallMvSizeMult = 1;
    if (mvSizeDisplay) mvSizeDisplay.innerText = '1.00x';
    syncClockSoloState();
    syncMvSize();
});
addResetOnClick(mvYDisplay, () => {
    smallMvYOffset = 0;
    if (mvYDisplay) mvYDisplay.innerText = 0;
    syncClockSoloState();
    syncMvSize();
});
addResetOnClick(mvXDisplay, () => {
    smallMvXOffset = 0;
    if (mvXDisplay) mvXDisplay.innerText = 0;
    syncClockSoloState();
    syncMvSize();
});
addResetOnClick(bgSizeDisplay, () => {
    bgSizeValue = isBgMouseAnim ? 105 : 100;
    if (bgSizeDisplay) bgSizeDisplay.innerText = `${(bgSizeValue / 100).toFixed(2)}X`;
    applyBgPosition();
});
addResetOnClick(bgXDisplay, () => {
    bgXOffset = 50;
    if (bgXDisplay) bgXDisplay.innerText = '0';
    applyBgPosition();
});
addResetOnClick(bgYDisplay, () => {
    bgYOffset = 50;
    if (bgYDisplay) bgYDisplay.innerText = '0';
    applyBgPosition();
});

makeBgFilterControl('bg-brightness-down', 'bg-brightness-up', 'bg-brightness-display', () => bgBrightness, (v) => { bgBrightness = v; }, 0, 100, 50);
makeBgFilterControl('bg-saturation-down', 'bg-saturation-up', 'bg-saturation-display', () => bgSaturation, (v) => { bgSaturation = v; }, 0, 100, 60);
makeBgFilterControl('bg-contrast-down', 'bg-contrast-up', 'bg-contrast-display', () => bgContrast, (v) => { bgContrast = v; }, 0, 100, 52);
makeBgFilterControl('bg-blur-down', 'bg-blur-up', 'bg-blur-display', () => bgBlur, (v) => { bgBlur = v; }, 0, 50, 0);

function closePresetDropdown() {
    if (presetCustomOptions && presetCustomSelect) {
        presetCustomOptions.style.display = 'none';
        presetCustomSelect.setAttribute('aria-expanded', 'false');
    }
}

function closePresetOsk() {
    if (presetOsk) presetOsk.style.display = 'none';
    if (presetKbdBtn) {
        presetKbdBtn.classList.remove('active');
        presetKbdBtn.setAttribute('aria-expanded', 'false');
    }
}

let isInteractingWithSettings = false;
let settingsInteractionResetTimer = null;
const clearSettingsInteractionResetTimer = () => {
    if (settingsInteractionResetTimer !== null) {
        clearTimeout(settingsInteractionResetTimer);
        settingsInteractionResetTimer = null;
    }
};
const resetSettingsInteraction = () => {
    clearSettingsInteractionResetTimer();
    isInteractingWithSettings = false;
};
const scheduleSettingsInteractionReset = () => {
    if (!isInteractingWithSettings) return;
    clearSettingsInteractionResetTimer();
    settingsInteractionResetTimer = setTimeout(() => {
        settingsInteractionResetTimer = null;
        isInteractingWithSettings = false;
    }, 0);
};

document.addEventListener('pointerdown', (e) => {
    clearSettingsInteractionResetTimer();
    isInteractingWithSettings = Boolean(settingsWidget && (settingsWidget.contains(e.target) || settingsBtn?.contains(e.target) || (confirmDeleteModal && confirmDeleteModal.contains(e.target)) || (restoreModal && restoreModal.contains(e.target)) || (creditModal && creditModal.contains(e.target))));
}, true);
document.addEventListener('mousedown', (e) => {
    clearSettingsInteractionResetTimer();
    isInteractingWithSettings = Boolean(settingsWidget && (settingsWidget.contains(e.target) || settingsBtn?.contains(e.target) || (confirmDeleteModal && confirmDeleteModal.contains(e.target)) || (restoreModal && restoreModal.contains(e.target)) || (creditModal && creditModal.contains(e.target))));
}, true);
window.addEventListener('pointerup', scheduleSettingsInteractionReset, true);
window.addEventListener('mouseup', scheduleSettingsInteractionReset, true);
window.addEventListener('pointercancel', resetSettingsInteraction, true);
window.addEventListener('blur', resetSettingsInteraction);

settingsWidget?.addEventListener('focusout', (e) => {
    if (!e.relatedTarget || !(e.relatedTarget instanceof Node) || !settingsWidget.contains(e.relatedTarget)) {
        resetSettingsInteraction();
    }
});

settingsBtn?.addEventListener('click', (e) => {
    resetSettingsInteraction();
    e.stopPropagation();
    const isOpen = settingsWidget ? settingsWidget.classList.toggle('show') : false;
    settingsBtn.classList.toggle('active', isOpen);
    settingsBtn.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) {
        if (!isHttpOrigin() && !localBridgeConnected && typeof probeLocalServerBridge === 'function') {
            probeLocalServerBridge();
        }
        playlistWidget?.classList.remove('show');
        closePlaylistDropdown();
        closePlaylistSearchOsk();
        syncClockSoloState();
    } else {
        closePresetDropdown();
        closePresetOsk();
        syncClockSoloState();
    }
    saveState();
});

settingsWidget?.addEventListener('click', () => {
    resetSettingsInteraction();
}, true);

settingsWidget?.addEventListener('click', (e) => {
    resetSettingsInteraction();
    e.stopPropagation();
});

document.addEventListener('click', (e) => {
    if (isInteractingWithSettings) {
        resetSettingsInteraction();
        return;
    }
    if (e === _dismissedConfirmOnEvent || e === _dismissedRestoreOnEvent || e === _dismissedAddSongOnEvent) {
        return;
    }
    const path = (typeof e.composedPath === 'function') ? e.composedPath() : [];
    const isInsideSettings = path.length > 0
        ? (path.includes(settingsWidget) || path.includes(settingsBtn) || (confirmDeleteModal && path.includes(confirmDeleteModal)) || (restoreModal && path.includes(restoreModal)) || (creditModal && path.includes(creditModal)))
        : (settingsWidget?.contains(e.target) || settingsBtn?.contains(e.target) || (confirmDeleteModal && confirmDeleteModal.contains(e.target)) || (restoreModal && restoreModal.contains(e.target)) || (creditModal && creditModal.contains(e.target)));
    if (settingsWidget?.classList.contains('show') && !isInsideSettings) {
        settingsWidget.classList.remove('show');
        settingsBtn?.classList.remove('active');
        settingsBtn?.setAttribute('aria-expanded', 'false');
        closePresetDropdown();
        if (typeof closePresetOsk === 'function') closePresetOsk();
        syncClockSoloState();
        saveState();
    }
});

mirrorLayoutCheckbox?.addEventListener('change', (e) => {
    isMirrored = e.target.checked;
    updateLayoutPosition();
    applySubtitleUI();
    updateSubtitlesData();
    saveState();
});

bgRadios.forEach((radio) => {
    radio.addEventListener('change', (e) => {
        doTransition(() => {
            failedMvSrc = '';
            bgMode = e.target.value;
            if (imageNavContainer) {
                imageNavContainer.style.display = (bgMode === 'image' || bgMode === 'song_mv_small') ? 'flex' : 'none';
            }
            renderBgGrid();
            applyBackground();
            saveState();
        }, 'image');
    });
});

chkUseDefaultBg?.addEventListener('change', () => {
    if (chkUseDefaultBg.checked) {
        if (isBgSlideshow) {
            isBgSlideshow = false;
            syncBgSlideshowUI();
        }
    } else {
        currentImageIndex = (userChosenBgIndex !== undefined && userChosenBgIndex !== null)
            ? userChosenBgIndex
            : 1;
    }
    renderBgGrid();
    applyBackground();
    refreshBgSlideshow(true);
    saveState();
});

playerFoldBtn?.addEventListener('click', () => {
    isPlayerFolded = !isPlayerFolded;
    if (isPlayerFolded) {
        playerWidget?.classList.add('absorbed');
        playlistWidget?.classList.remove('show');
        closePlaylistDropdown();
        closePlaylistSearchOsk();
        playerFoldBtn.classList.remove('active');
    } else {
        playerWidget?.classList.remove('absorbed');
        playerFoldBtn.classList.add('active');
    }
    playerFoldBtn.setAttribute('aria-pressed', String(!isPlayerFolded));
    syncClockSoloState();
    syncMvSize();
    saveState();
});

const togglePlaylistDrawer = () => {
    const isShown = playlistWidget?.classList.toggle('show');
    coverWrapper?.setAttribute('aria-expanded', String(Boolean(isShown)));
    if (isShown) {
        if (!isHttpOrigin() && !localBridgeConnected && typeof probeLocalServerBridge === 'function') {
            probeLocalServerBridge();
        }
        if (settingsWidget?.classList.contains('show')) {
            settingsWidget.classList.remove('show');
            settingsBtn?.classList.remove('active');
            settingsBtn?.setAttribute('aria-expanded', 'false');
            closePresetDropdown();
            closePresetOsk();
        }
    } else {
        closePlaylistDropdown();
        closePlaylistSearchOsk();
    }
    syncClockSoloState();
    saveState();
};
coverWrapper?.addEventListener('click', togglePlaylistDrawer);
coverWrapper?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        togglePlaylistDrawer();
    }
});

async function performResetSettings(opts = { settings: true, playlists: true, presets: false, media: false }) {
    if (isResettingSettings) return;
    const doSettings = Boolean(opts && opts.settings);
    const doPlaylists = Boolean(opts && opts.playlists);
    const doPresets = Boolean(opts && opts.presets);
    const doMedia = Boolean(opts && opts.media);
    if (!doSettings && !doPlaylists && !doPresets && !doMedia) return;

    isResettingSettings = true;
    let failedMediaDeletes = 0;
    const currentSongBeforeKey = playlist[currentIndex] ? getSongKey(playlist[currentIndex]) : '';

    try {
        closeRestoreModal();
        closeDeleteConfirm(false);
        creditModal?.classList.remove('show');
        if (addSongModal?.classList.contains('show') && typeof closeAddSongModal === 'function') closeAddSongModal();

        if (doMedia) {
            const removedCustomSongKeys = new Set();
            const removedCustomBgKeys = new Set();
            if (localDiskApiAvailable) {
                for (const s of [...diskCustomSongs]) {
                    const k = getSongKey(s);
                    const ok = await purgeDiskSongResources(s);
                    if (ok) {
                        if (k) removedCustomSongKeys.add(k);
                    } else {
                        failedMediaDeletes++;
                    }
                }
                for (const b of [...diskCustomBgs]) {
                    const k = getBgBinKey(b);
                    const ok = await purgeDiskBgResources(b, { skipRebuild: true });
                    if (ok) {
                        if (k) removedCustomBgKeys.add(normalizeLegacyBgUrl(k).toLowerCase());
                    } else {
                        failedMediaDeletes++;
                    }
                }
            }

            if (!isHttpOrigin()) {
                const songsCleared = await idbClear('custom_songs');
                if (songsCleared) {
                    for (const s of idbCustomSongs) {
                        const k = getSongKey(s);
                        if (k) removedCustomSongKeys.add(k);
                        if (s.genericSubtitle) {
                            inlineSrtRegistry.delete(s.genericSubtitle);
                            subtitleCache.delete(s.genericSubtitle);
                        }
                        if (s.subtitle && typeof s.subtitle === 'object') {
                            Object.values(s.subtitle).forEach((subKey) => {
                                if (typeof subKey === 'string' && subKey.startsWith('idb-srt:')) {
                                    inlineSrtRegistry.delete(subKey);
                                    subtitleCache.delete(subKey);
                                }
                            });
                        }
                        if (s.rawMusicFile) delete karaokeMap[s.rawMusicFile];
                    }
                    for (const urls of idbSongObjectUrls.values()) {
                        (urls || []).forEach((u) => { try { URL.revokeObjectURL(u); } catch {} });
                    }
                    idbSongObjectUrls.clear();
                    idbCustomSongs = [];
                } else if (idbCustomSongs.length > 0) {
                    failedMediaDeletes += idbCustomSongs.length;
                }

                const bgsCleared = await idbClear('custom_bgs');
                if (bgsCleared) {
                    for (const b of idbCustomBgs) {
                        const k = getBgBinKey(b);
                        if (k) removedCustomBgKeys.add(normalizeLegacyBgUrl(k).toLowerCase());
                    }
                    for (const url of idbBgObjectUrls.values()) {
                        if (url) { try { URL.revokeObjectURL(url); } catch {} }
                    }
                    idbBgObjectUrls.clear();
                    idbCustomBgs = [];
                } else if (idbCustomBgs.length > 0) {
                    failedMediaDeletes += idbCustomBgs.length;
                }
            }

            if (removedCustomSongKeys.size > 0) {
                for (const k of removedCustomSongKeys) {
                    deletedSongKeys.delete(k);
                    permanentlyDeletedSongKeys.delete(k);
                }
                if (!doPlaylists && Array.isArray(userPlaylists)) {
                    for (const pl of userPlaylists) {
                        if (!pl) continue;
                        if (Array.isArray(pl.order)) {
                            pl.order = pl.order.filter((k) => !removedCustomSongKeys.has(k));
                        }
                        if (pl.prefs && typeof pl.prefs === 'object') {
                            for (const k of removedCustomSongKeys) {
                                delete pl.prefs[k];
                            }
                        }
                        if (pl.currentSongKey && removedCustomSongKeys.has(pl.currentSongKey)) {
                            pl.currentSongKey = null;
                        }
                    }
                }
            }
            if (removedCustomBgKeys.size > 0) {
                for (const keySet of [deletedBgUrls, permanentlyDeletedBgUrls]) {
                    for (const u of [...keySet]) {
                        if (removedCustomBgKeys.has(normalizeLegacyBgUrl(u).toLowerCase())) {
                            keySet.delete(u);
                        }
                    }
                }
                for (const s of [...builtinMasterSongs, ...weDirMvSongs, ...diskCustomSongs, ...idbCustomSongs]) {
                    if (s && typeof s.defaultBgKey === 'string' && s.defaultBgKey) {
                        const norm = normalizeLegacyBgUrl(s.defaultBgKey).toLowerCase();
                        if (removedCustomBgKeys.has(norm)) s.defaultBgKey = '';
                    }
                }
            }

            try { localStorage.removeItem(STORAGE_DURATION_KEY); } catch {}
            allMasterSongs = [...builtinMasterSongs, ...diskCustomSongs, ...weDirMvSongs, ...idbCustomSongs];
            rebuildPlaylistFromMaster();
            rebuildAvailableBackgrounds();
        }

        if (doPresets) {
            try { localStorage.removeItem(STORAGE_PRESETS_KEY); } catch {}
            await durableStoreDelete('presets');
            userPresets = [];
            if (savedPresetName && !builtinPresets.some((p) => p.name === savedPresetName)) {
                savedPresetName = null;
            }
            populatePresetSelect(savedPresetName || 'Power (Recommended)');
        }

        if (doSettings) {
            try {
                localStorage.removeItem(STORAGE_STATE_KEY);
                localStorage.removeItem(STORAGE_DURATION_KEY);
            } catch {}
            await durableStoreDelete('state');
            deletedSongKeys.clear();
            deletedBgUrls.clear();
            permanentlyDeletedSongKeys.clear();
            permanentlyDeletedBgUrls.clear();
            rebuildPlaylistFromMaster();
            rebuildAvailableBackgrounds();
            if (!doPlaylists) {
                const activePl = userPlaylists.find((pl) => pl.id === activePlaylistId) || userPlaylists[0];
                if (activePl) applyPlaylistEntryToRuntime(activePl);
            }
            applyStateObject(DEFAULT_SETTINGS, { preserveUserPlaylists: !doPlaylists });
            pauseSong();
            clearPendingResume();
            if (audio.readyState > 0) {
                try { audio.currentTime = 0; } catch {}
            }
            if (localVideo) {
                localVideo.pause();
                if (localVideo.readyState > 0) {
                    try { localVideo.currentTime = 0; } catch {}
                }
                localVideo.style.opacity = '0';
            }
            if (videoContainer) videoContainer.style.display = 'none';
            if (visCheckbox) visCheckbox.checked = DEFAULT_SETTINGS.visEnabled;
            syncVisualizerVisibility();
            if (typeof transitionQueue !== 'undefined') transitionQueue.length = 0;
            plSearchQuery = '';
            if (plSearchInput) plSearchInput.value = '';
            if (plSearchClearBtn) plSearchClearBtn.style.display = 'none';
            if (typeof closePlaylistSearchOsk === 'function') closePlaylistSearchOsk();
            if (presetOsk) presetOsk.style.display = 'none';
            if (presetKbdBtn) {
                presetKbdBtn.classList.remove('active');
                presetKbdBtn.setAttribute('aria-expanded', 'false');
            }
            weContainerOpacityOverride = null;
            applyContainerOpacityOverride(null);
            savedPresetName = null;
            populatePresetSelect('Power (Recommended)');
            resetBgOrder();
            pendingBgOrderUrls = null;
            pendingCurrentBgKey = '';
            pendingUserChosenBgKey = '';
            bgGridOffset = 0;
            isShuffle = false;
            updateShuffleBtnUI();
            currentIndex = 0;
            plOffset = 0;
        }

        if (doPlaylists) {
            try { localStorage.removeItem(STORAGE_PLAYLISTS_KEY); } catch {}
            await durableStoreDelete('playlists');
            userPlaylists = [];
            activePlaylistId = 'default';
            closePlaylistDropdown();
            playlist.forEach((song) => { song.selected = song.default !== false; });
            restoreBasePlaylistOrder();
            ensureInitialPlaylist();
            syncActivePlaylistFromRuntime();
            renderPlaylistDropdown();
            currentIndex = 0;
            plOffset = 0;
        }

        updateRestoreButtonsUI();

        if (!doSettings) {
            if (doMedia) {
                if (!doPlaylists) {
                    const activePl = userPlaylists.find((pl) => pl.id === activePlaylistId) || userPlaylists[0];
                    if (activePl) applyPlaylistEntryToRuntime(activePl);
                }
                const visible = getVisibleBgOrder();
                const fallbackIdx = visible.length > 0 ? visible[0] : (maxImageCount > 0 ? 1 : 0);
                const curBgKey = (currentImageIndex >= 1 && currentImageIndex <= maxImageCount) ? getBgBinKey(availableBackgrounds[currentImageIndex]) : '';
                if (currentImageIndex < 1 || currentImageIndex > maxImageCount || (curBgKey && (deletedBgUrls.has(curBgKey) || permanentlyDeletedBgUrls.has(curBgKey)))) {
                    currentImageIndex = fallbackIdx;
                }
                const chosenBgKey = (userChosenBgIndex >= 1 && userChosenBgIndex <= maxImageCount) ? getBgBinKey(availableBackgrounds[userChosenBgIndex]) : '';
                if (userChosenBgIndex < 1 || userChosenBgIndex > maxImageCount || (chosenBgKey && (deletedBgUrls.has(chosenBgKey) || permanentlyDeletedBgUrls.has(chosenBgKey)))) {
                    userChosenBgIndex = fallbackIdx;
                }
            }
            renderBgGrid();
            refreshBgSlideshow(true);
            renderPlaylistDropdown();
            const matchedIdx = currentSongBeforeKey ? playlist.findIndex((s) => getSongKey(s) === currentSongBeforeKey) : -1;
            const currentSongStillExists = matchedIdx >= 0;
            if (doPlaylists || currentIndex >= playlist.length || (doMedia && currentSongBeforeKey && !currentSongStillExists)) {
                pauseSong();
                clearPendingResume();
                currentIndex = 0;
                plOffset = 0;
                renderPlaylist();
                await loadSong(0);
            } else {
                if (currentSongStillExists) currentIndex = matchedIdx;
                renderPlaylist();
                if (doMedia) applyBackground();
            }
            saveState();
            saveUserPlaylists();
        } else {
            if (!doPlaylists) {
                const activePl = userPlaylists.find((pl) => pl.id === activePlaylistId) || userPlaylists[0];
                if (activePl) applyPlaylistEntryToRuntime(activePl);
                renderPlaylistDropdown();
                saveUserPlaylists();
            }
            renderBgGrid();
            refreshBgSlideshow(true);
            renderPlaylist();
            await loadSong(0);
            if (window.lastWeProps && window.wallpaperPropertyListener?.applyUserProperties) {
                const propsToReplay = { ...window.lastWeProps };
                delete propsToReplay.custom_bg_dir;
                delete propsToReplay.custom_mv_dir;
                window.wallpaperPropertyListener.applyUserProperties(propsToReplay);
            }
        }
    } finally {
        isResettingSettings = false;
    }

    const toastMsg = failedMediaDeletes > 0
        ? t('resetPartialErrorToast', 'Reset finished, but $1 item(s) could not be deleted from disk.').replace('$1', String(failedMediaDeletes))
        : t('resetDoneToast', 'Reset complete.');
    showUploadToast(toastMsg, resetSettingsBtn, 3200);
}

resetSettingsBtn?.addEventListener('click', async () => {
    if (isResettingSettings) return;
    const uploadedSongsCount = idbCustomSongs.length + (localDiskApiAvailable ? diskCustomSongs.length : 0);
    const uploadedBgsCount = idbCustomBgs.length + (localDiskApiAvailable ? diskCustomBgs.length : 0);
    const baseMediaDesc = t('confirmResetOptMediaDesc', 'Permanently erase uploaded songs, MVs, covers, subtitles & backgrounds from wallpaper storage. Frees disk space or cleans data before unsubscribing.');
    const mediaDesc = (uploadedSongsCount + uploadedBgsCount) > 0
        ? `${baseMediaDesc} (${t('confirmResetOptMediaCount', '$1 song(s), $2 BG(s)').replace('$1', String(uploadedSongsCount)).replace('$2', String(uploadedBgsCount))})`
        : baseMediaDesc;

    const confirmed = await showDeleteConfirm({
        variant: 'reset',
        doubleConfirm: true,
        message: t('confirmResetMsg', 'Choose what you want to reset:'),
        checkboxes: [
            {
                id: 'settings',
                label: t('confirmResetOptSettingsTitle', 'Settings & Hidden Items'),
                desc: t('confirmResetOptSettingsDesc', 'Layout, background, subtitles, clock, visualizer, audio, Restore Bin & permanently hidden items.'),
                checked: true
            },
            {
                id: 'playlists',
                label: t('confirmResetOptPlaylistsTitle', 'Custom Playlists & Selections'),
                desc: t('confirmResetOptPlaylistsDesc', 'All custom playlists and song checkboxes.'),
                checked: true
            },
            {
                id: 'presets',
                label: t('confirmResetOptPresetsTitle', 'Saved Presets'),
                desc: t('confirmResetOptPresetsDesc', 'All user-saved presets. Built-in presets stay intact.'),
                checked: false
            },
            {
                id: 'media',
                label: t('confirmResetOptMediaTitle', 'Uploaded Songs & Backgrounds'),
                desc: mediaDesc,
                checked: false,
                tone: 'danger'
            }
        ],
        details: [
            {
                heading: t('confirmResetKeptHeading', 'Always kept safe:'),
                tone: 'safe',
                items: [
                    t('confirmResetKeptPcFiles', 'Original files in your PC Custom Folders')
                ]
            }
        ],
        hint: t('confirmResetHint', 'Double confirmation: click Reset below, then click again to confirm.')
    });
    if (confirmed) {
        const checkedMap = getLastConfirmCheckedMap();
        await performResetSettings(checkedMap);
    }
});

/* ==========================================================================
   Subtitles & Furigana Engine (Event + Timer Driven, Optional rAF in Power)
   ========================================================================== */
function timeToSeconds(str) {
    try {
        const token = String(str || '').trim().split(/\s+/)[0] || '';
        const parts = token.split(':');
        if (parts.length < 2 || parts.length > 3) return NaN;
        const secRaw = parts[parts.length - 1];
        const secParts = secRaw.split(/[,.]/);
        if (secParts.length > 2 || !/^\d+$/.test(secParts[0])) return NaN;
        if (secParts.length === 2 && !/^\d+$/.test(secParts[1])) return NaN;
        const mRaw = parts[parts.length - 2];
        const hRaw = parts.length === 3 ? parts[0] : '0';
        if (!/^\d+$/.test(mRaw) || !/^\d+$/.test(hRaw)) return NaN;
        const s = parseInt(secParts[0], 10);
        const ms = secParts.length === 2 ? parseInt(secParts[1].padEnd(3, '0').slice(0, 3), 10) : 0;
        const m = parseInt(mRaw, 10);
        const h = parseInt(hRaw, 10);
        if ([h, m, s, ms].some((n) => !Number.isFinite(n) || n < 0)) return NaN;
        return h * 3600 + m * 60 + s + ms / 1000;
    } catch {
        return NaN;
    }
}

function extractCueSingerTag(rawText) {
    const tagMap = {
        m: 'm', male: 'm', boy: 'm',
        f: 'f', female: 'f', girl: 'f',
        a: 'a', all: 'a',
        b: 'b', both: 'b', duet: 'b',
        c: 'c', chorus: 'c',
        t: 't', trio: 't',
        s1: 's1', '1': 's1',
        s2: 's2', '2': 's2',
        s3: 's3', '3': 's3',
        s4: 's4', '4': 's4',
        s5: 's5', '5': 's5',
        s6: 's6', '6': 's6',
        s7: 's7', '7': 's7',
        s8: 's8', '8': 's8'
    };
    const m = rawText.match(/^\s*\[(m|male|boy|f|female|girl|a|b|both|duet|all|c|chorus|t|trio|s?[1-8])\]\s*/i);
    if (!m) return { singer: 'n', text: rawText };
    const singer = tagMap[m[1].toLowerCase()] || 'n';
    return { singer, text: rawText.slice(m[0].length) };
}

function stripVisibleSubTags(rawJoined) {
    return String(rawJoined || '')
        .replace(/<rt\b[^>]*>[^<]*<\/rt>/gi, '')
        .replace(/<\/?(?:ruby|rt|rp|b|i|u|br|font)\b[^>]*>/gi, '');
}

function finalizeSubtitleCues(cues) {
    cues.sort((a, b) => a.start - b.start || a.end - b.end);
    const usedCueNos = new Set();
    let seqNo = 1;
    for (const cue of cues) {
        let no = cue.cueNo;
        if (no < 1 || usedCueNos.has(no)) {
            while (usedCueNos.has(seqNo)) seqNo++;
            no = seqNo++;
        }
        usedCueNos.add(no);
        cue.cueNo = no;
        const singerAttr = cue.singer !== 'n' ? ` data-singer="${cue.singer}"` : '';
        cue.text = `<span class="k" data-n="${no}" data-s="${cue.start}" data-e="${cue.end}"${singerAttr}>${sanitizeSubHtml(cue.rawJoined)}</span>`;
    }
    return cues;
}

function buildNormalizedWordTimings(events, start, end, totalVisLen) {
    if (!Array.isArray(events) || events.length === 0 || totalVisLen <= 0 || end <= start) return null;
    const pts = [];
    if (events[0].t > start + 0.005) {
        pts.push({ t: start, pct: 0, visOffset: 0 });
    }
    let lastT = start;
    let lastPct = 0;
    for (const ev of events) {
        const t = Math.max(lastT, Math.min(end, ev.t));
        const pct = Math.max(lastPct, Math.min(100, (ev.visOffset / totalVisLen) * 100));
        pts.push({ t, pct, visOffset: ev.visOffset });
        lastT = t;
        lastPct = pct;
    }
    if (lastPct < 99.9 || lastT < end - 0.005) {
        pts.push({ t: Math.max(lastT, end), pct: 100, visOffset: totalVisLen });
    }
    return pts.length >= 2 ? pts : null;
}

function parseLRC(rawText) {
    if (typeof rawText !== 'string' || !rawText) return [];
    const normalizedText = rawText.replace(/^\uFEFF/, '').replace(/\0/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = normalizedText.split('\n');
    let offsetSec = 0;
    for (const line of lines) {
        const offMatch = line.trim().match(/^\[offset\s*:\s*([+-]?\d+)\s*\]$/i);
        if (offMatch) {
            offsetSec = clampNum(parseInt(offMatch[1], 10), -30000, 30000, 0) / 1000;
        }
    }
    const rawEntries = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (/^\[offset\s*:/i.test(trimmed)) continue;
        const tsMatches = [...trimmed.matchAll(/\[(\d{1,3}:\d{2}(?:[.,]\d{1,3})?)\]/g)];
        if (tsMatches.length === 0) continue;
        let idxAfter = 0;
        for (const m of tsMatches) {
            if (m.index === idxAfter) idxAfter += m[0].length;
            else break;
        }
        if (idxAfter === 0) continue;
        const lyricBody = trimmed.slice(idxAfter).trim();
        for (let k = 0; k < tsMatches.length; k++) {
            const m = tsMatches[k];
            if (m.index > idxAfter) break;
            const tSec = timeToSeconds(m[1]);
            if (!Number.isFinite(tSec) || tSec < 0) continue;
            rawEntries.push({ start: Math.max(0, tSec - offsetSec), body: lyricBody });
        }
    }
    rawEntries.sort((a, b) => a.start - b.start);
    const cues = [];
    for (let i = 0; i < rawEntries.length; i++) {
        const cur = rawEntries[i];
        if (!cur.body) continue;
        const cleanBody = cur.body.replace(/\{\\[^}\r\n{]*\}/g, '').replace(/<\/?font\b[^>]*>/gi, '').trim();
        if (!cleanBody) continue;
        const { singer, text: strippedBody } = extractCueSingerTag(cleanBody);
        const start = cur.start;
        let nextStart = NaN;
        for (let j = i + 1; j < rawEntries.length; j++) {
            if (rawEntries[j].start > start + 0.02) {
                nextStart = rawEntries[j].start;
                break;
            }
        }
        const inlineTagRe = /<(\d{1,3}:\d{2}(?:[.,]\d{1,3})?)>/g;
        let lastIndex = 0;
        let match;
        let assembled = '';
        let visOffset = 0;
        const wordEvents = [];
        while ((match = inlineTagRe.exec(strippedBody)) !== null) {
            const chunk = strippedBody.slice(lastIndex, match.index);
            assembled += chunk;
            visOffset += stripVisibleSubTags(chunk).length;
            const wt = timeToSeconds(match[1]);
            if (Number.isFinite(wt)) {
                wordEvents.push({ t: Math.max(start, wt - offsetSec), visOffset });
            }
            lastIndex = match.index + match[0].length;
        }
        const tail = strippedBody.slice(lastIndex);
        assembled += tail;
        const totalVisLen = visOffset + stripVisibleSubTags(tail).length;
        const rawJoined = assembled.trim();
        if (!stripVisibleSubTags(rawJoined).trim()) continue;
        const lastWordT = wordEvents.length > 0 ? wordEvents[wordEvents.length - 1].t : start;
        const fallbackEnd = wordEvents.length > 0 ? Math.max(start + 0.5, lastWordT + 0.8) : (start + 4.5);
        const end = Number.isFinite(nextStart) ? Math.max(start + 0.05, Math.min(nextStart, Math.max(fallbackEnd, start + 12))) : fallbackEnd;
        const wordTimings = buildNormalizedWordTimings(wordEvents, start, end, totalVisLen);
        cues.push({ cueNo: 0, singer, start, end, rawJoined, wordTimings, text: '' });
    }
    return finalizeSubtitleCues(cues);
}

function parseASS(rawText) {
    if (typeof rawText !== 'string' || !rawText) return [];
    const normalizedText = rawText.replace(/^\uFEFF/, '').replace(/\0/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    let inEvents = false;
    let formatCols = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    const cues = [];
    for (const rawLine of normalizedText.split('\n')) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        if (/^\[[^\]]+\]$/.test(trimmed)) {
            inEvents = /^\[Events\]$/i.test(trimmed);
            continue;
        }
        if (/^Format\s*:/i.test(trimmed) && (inEvents || /Start/i.test(trimmed))) {
            formatCols = trimmed.replace(/^Format\s*:/i, '').split(',').map((c) => c.trim().toLowerCase());
            continue;
        }
        if (!/^Dialogue\s*:/i.test(trimmed)) continue;
        const payload = trimmed.replace(/^Dialogue\s*:/i, '').trimStart();
        const colIdx = (name) => formatCols.indexOf(name);
        const sIdx = colIdx('start');
        const eIdx = colIdx('end');
        const tIdx = colIdx('text');
        if (sIdx < 0 || eIdx < 0 || tIdx < 0) continue;
        const parts = new Array(formatCols.length).fill('');
        let startIdx = 0;
        let endIdx = payload.length;
        for (let col = 0; col < tIdx; col++) {
            const commaIdx = payload.indexOf(',', startIdx);
            if (commaIdx === -1) { startIdx = payload.length; break; }
            parts[col] = payload.slice(startIdx, commaIdx).trim();
            startIdx = commaIdx + 1;
        }
        for (let col = formatCols.length - 1; col > tIdx; col--) {
            if (endIdx <= startIdx) { endIdx = startIdx; break; }
            const commaIdx = payload.lastIndexOf(',', endIdx - 1);
            if (commaIdx < startIdx) { endIdx = startIdx; break; }
            parts[col] = payload.slice(commaIdx + 1, endIdx).trim();
            endIdx = commaIdx;
        }
        parts[tIdx] = payload.slice(startIdx, endIdx).trim();
        if (!parts[tIdx]) continue;
        const start = timeToSeconds(parts[sIdx]);
        const end = timeToSeconds(parts[eIdx]);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

        let rawAssText = parts[tIdx]
            .replace(/\\[Nn]/g, '\n')
            .replace(/\\h/g, ' ')
            .replace(/<\/?font\b[^>]*>/gi, '');

        let singer = 'n';
        const plainPrefixCheck = rawAssText.replace(/^\s*(?:\{[^}\r\n]*\}\s*)*/, '');
        const inlineTag = extractCueSingerTag(plainPrefixCheck);
        if (inlineTag.singer !== 'n') {
            singer = inlineTag.singer;
            rawAssText = rawAssText.replace(/^\s*(?:\{[^}\r\n]*\}\s*)*\[(?:m|male|boy|f|female|girl|a|b|both|duet|all|c|chorus|t|trio|s?[1-8])\]\s*/i, (m) => m.replace(/\s*\[[^\]]+\]\s*$/i, ''));
        } else {
            const nameVal = colIdx('name') >= 0 ? (parts[colIdx('name')] || '').trim() : '';
            const styleVal = colIdx('style') >= 0 ? (parts[colIdx('style')] || '').trim() : '';
            const fromName = nameVal ? extractCueSingerTag(`[${nameVal}]`) : { singer: 'n' };
            const fromStyle = styleVal ? extractCueSingerTag(`[${styleVal}]`) : { singer: 'n' };
            singer = fromName.singer !== 'n' ? fromName.singer : fromStyle.singer;
        }

        const overrideRe = /\{([^}\r\n]*)\}/g;
        let lastIdx = 0;
        let m;
        let cleanText = '';
        let kCursorSec = start;
        const rawWordEvents = [];
        while ((m = overrideRe.exec(rawAssText)) !== null) {
            const chunk = rawAssText.slice(lastIdx, m.index);
            if (chunk) cleanText += chunk;
            const tagBody = m[1];
            let blockDurSec = 0;
            const kMatches = [...tagBody.matchAll(/\\(?:kf|ko|K|k)(\d+)/g)];
            for (const km of kMatches) {
                blockDurSec += parseInt(km[1], 10) / 100;
            }
            if (blockDurSec > 0) {
                rawWordEvents.push({ t: kCursorSec, cleanIdx: cleanText.length });
                kCursorSec += blockDurSec;
            }
            lastIdx = m.index + m[0].length;
        }
        cleanText += rawAssText.slice(lastIdx);

        // Compute surviving trimmed line spans so visOffset & totalVisLen match rawJoined exactly
        const trimmedSpans = [];
        const cleanLines = [];
        let lineScanPos = 0;
        for (const rawLine of cleanText.split('\n')) {
            const lineStart = lineScanPos;
            const lineEnd = lineStart + rawLine.length;
            lineScanPos = lineEnd + 1;
            const trimmed = rawLine.trim();
            if (!trimmed) continue;
            const leadTrim = rawLine.length - rawLine.trimStart().length;
            trimmedSpans.push({ start: lineStart + leadTrim, end: lineStart + leadTrim + trimmed.length, text: trimmed });
            cleanLines.push(trimmed);
        }
        const rawJoined = cleanLines.join('<br>');
        if (!stripVisibleSubTags(rawJoined).trim()) continue;
        const mapCleanIdxToVisOffset = (idx) => {
            let offset = 0;
            for (const span of trimmedSpans) {
                if (idx <= span.start) break;
                if (idx >= span.end) {
                    offset += stripVisibleSubTags(span.text).length;
                } else {
                    offset += stripVisibleSubTags(span.text.slice(0, idx - span.start)).length;
                    break;
                }
            }
            return offset;
        };
        const totalVisLen = mapCleanIdxToVisOffset(cleanText.length);
        const wordEvents = rawWordEvents.map((ev) => ({ t: ev.t, visOffset: mapCleanIdxToVisOffset(ev.cleanIdx) }));
        if (wordEvents.length > 0 && kCursorSec > start) {
            wordEvents.push({ t: Math.min(end, kCursorSec), visOffset: totalVisLen });
        }
        const wordTimings = buildNormalizedWordTimings(wordEvents, start, end, totalVisLen);
        cues.push({ cueNo: 0, singer, start, end, rawJoined, wordTimings, text: '' });
    }
    return finalizeSubtitleCues(cues);
}

function parseSRT(rawText) {
    if (typeof rawText !== 'string' || !rawText) return [];
    const normalizedText = rawText
        .replace(/^\uFEFF/, '')
        .replace(/\0/g, '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');
    const hasSrtTimestampLine = /(?:^|\n)\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\s*-->\s*(?:\d{1,2}:)?\d{1,2}:\d{2}/.test(normalizedText);
    if (!hasSrtTimestampLine && (/(?:^|\n)\s*\[Events\]/i.test(normalizedText) || /(?:^|\n)\s*Dialogue\s*:/i.test(normalizedText))) {
        return parseASS(normalizedText);
    }
    if (!hasSrtTimestampLine && /(?:^|\n)\s*\[\d{1,3}:\d{2}(?:[.,]\d{1,3})?\]/.test(normalizedText)) {
        return parseLRC(normalizedText);
    }
    const srtText = normalizedText
        .replace(/\n(?=\d+\n(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?\s*-->)/g, '\n\n');
    const blocks = srtText.split(/\n[ \t]*\n+/);
    const cues = [];
    for (const block of blocks) {
        const lines = block.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
        if (lines.length < 2) continue;
        const timeLineIdx = lines[0].includes('-->') ? 0 : (lines[1]?.includes('-->') ? 1 : -1);
        if (timeLineIdx === -1 || lines.length <= timeLineIdx + 1) continue;
        const times = lines[timeLineIdx].split(/\s*-->\s*/);
        if (times.length !== 2) continue;
        const start = timeToSeconds(times[0]);
        const end = timeToSeconds(times[1]);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

        const cleanedLines = lines
            .slice(timeLineIdx + 1)
            .map((l) => l.replace(/\{\\[^}\r\n{]*\}/g, '').replace(/<\/?font\b[^>]*>/gi, '').trim())
            .filter(Boolean);
        if (cleanedLines.length === 0) continue;

        const { singer, text: strippedFirst } = extractCueSingerTag(cleanedLines[0]);
        if (strippedFirst) cleanedLines[0] = strippedFirst;
        else cleanedLines.shift();
        if (cleanedLines.length === 0) continue;
        const rawJoined = cleanedLines.join('<br>');
        const visibleText = stripVisibleSubTags(rawJoined).trim();
        if (!visibleText) continue;
        const parsedNo = (timeLineIdx === 1 && /^\d+$/.test(lines[0])) ? parseInt(lines[0], 10) : 0;
        cues.push({
            cueNo: parsedNo >= 1 ? parsedNo : 0,
            singer,
            start,
            end,
            rawJoined,
            text: ''
        });
    }
    return finalizeSubtitleCues(cues);
}

const MAX_SUBTITLE_CACHE = 100;
function cacheSubtitles(url, parsed) {
    if (!url) return parsed;
    if (subtitleCache.size >= MAX_SUBTITLE_CACHE && !subtitleCache.has(url)) {
        const oldestKey = subtitleCache.keys().next().value;
        if (oldestKey !== undefined) subtitleCache.delete(oldestKey);
    }
    subtitleCache.set(url, parsed);
    return parsed;
}

function decodeSrtArrayBuffer(buf, langHint = '') {
    if (!buf) return '';
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (bytes.length === 0) return '';
    let text = '';
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
        text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
    } else if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
        text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
    } else {
        const hasUtf8Bom = bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF;
        const payload = hasUtf8Bom ? bytes.subarray(3) : bytes;
        try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(payload);
        } catch {
            const hint = String(langHint || '').toLowerCase();
            const candidates = hint === 'ko'
                ? ['euc-kr', 'windows-1252']
                : (hint === 'zh'
                    ? ['gb18030', 'big5', 'windows-1252']
                    : ['shift_jis', 'euc-jp', 'euc-kr', 'gb18030', 'big5', 'windows-1252']);
            let decoded = '';
            for (const enc of candidates) {
                try {
                    decoded = new TextDecoder(enc, { fatal: true }).decode(payload);
                    break;
                } catch {}
            }
            text = decoded || new TextDecoder('utf-8').decode(payload);
        }
    }
    return text.replace(/^\uFEFF/, '').replace(/\0/g, '');
}

function readSrtViaXhr(url) {
    if (typeof XMLHttpRequest !== 'function') return Promise.resolve(null);
    return new Promise((resolve) => {
        try {
            const xhr = new XMLHttpRequest();
            xhr.open('GET', url, true);
            xhr.responseType = 'arraybuffer';
            xhr.timeout = 8000;
            xhr.onload = () => {
                if ((xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)) && xhr.response) {
                    resolve(xhr.response);
                } else {
                    resolve(null);
                }
            };
            xhr.onerror = () => resolve(null);
            xhr.ontimeout = () => resolve(null);
            xhr.send();
        } catch {
            resolve(null);
        }
    });
}

async function fetchSubtitles(url, langHint = '') {
    if (!url) return [];
    if (subtitleCache.has(url)) {
        return subtitleCache.get(url);
    }
    if (url.startsWith('idb-srt:')) {
        const rawText = inlineSrtRegistry.get(url);
        if (typeof rawText !== 'string') return [];
        const parsed = parseSRT(rawText);
        return cacheSubtitles(url, parsed);
    }
    const isFileUrl = url.toLowerCase().startsWith('file:///') || (typeof location !== 'undefined' && location.protocol === 'file:');
    const fetchUrl = encodeRelativeAssetUrl(url);
    try {
        const res = await fetch(fetchUrl);
        if (res.ok) {
            const rawText = typeof res.arrayBuffer === 'function'
                ? decodeSrtArrayBuffer(await res.arrayBuffer(), langHint)
                : await res.text();
            const parsed = parseSRT(rawText);
            return cacheSubtitles(url, parsed);
        }
    } catch (err) {
        if (!isFileUrl) console.warn('Subtitle load failed:', err);
    }
    if (isFileUrl) {
        const buf = await readSrtViaXhr(fetchUrl);
        if (buf) {
            const parsed = parseSRT(decodeSrtArrayBuffer(buf, langHint));
            return cacheSubtitles(url, parsed);
        }
    }
    return [];
}

/* ==========================================================================
   Karaoke Wipe & Singer Colors
   Data: karaoke.json (per song, keyed by the Japanese .srt path).
   Cues carry <span class="k" data-n data-s data-e>; progress is estimated from
   cue timing because the .srt files have no per-word timestamps.
   ========================================================================== */
const KARAOKE_SINGERS = ['m', 'f', 'a', 'b', 'c', 't', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 'n'];
const SINGER_HEX_COLORS = Object.freeze({
    m: '#6fb8ff', f: '#ff8ac2', c: '#ffd166',
    s1: '#ff6b6b', s2: '#4dabf7', s3: '#51cf66', s4: '#ffd43b',
    s5: '#b197fc', s6: '#ffa94d', s7: '#22d3ee', s8: '#f783ac'
});

function updateDynamicAllSingerGradient() {
    const seen = [];
    const addSinger = (s) => {
        if (s && Object.prototype.hasOwnProperty.call(SINGER_HEX_COLORS, s) && !seen.includes(s)) {
            seen.push(s);
        }
    };
    if (karaokeSong && Array.isArray(karaokeSong.lines)) {
        for (const r of karaokeSong.lines) addSinger(r?.singer);
    }
    for (const lang of SUB_LANGS) {
        const cues = currentSubtitles?.[lang];
        if (!Array.isArray(cues)) continue;
        for (const cue of cues) addSinger(cue?.singer);
    }
    const rootStyle = document.documentElement?.style;
    if (!rootStyle) return;
    if (seen.length >= 2) {
        const allColors = seen.map((s) => SINGER_HEX_COLORS[s]);
        const n = allColors.length - 1;
        const staticStops = allColors.map((c, i) => `${c} ${((i / n) * 100).toFixed(1)}%`).join(', ');
        rootStyle.setProperty('--k-all-grad', `linear-gradient(90deg, ${staticStops})`);
        const capped = allColors.length <= 8
            ? allColors
            : Array.from({ length: 8 }, (_, idx) => allColors[Math.round((idx / 7) * n)]);
        if (document.body) document.body.dataset.allN = String(capped.length);
        for (let i = 0; i < 8; i++) {
            if (i < capped.length) rootStyle.setProperty(`--ka${i}`, capped[i]);
            else rootStyle.removeProperty(`--ka${i}`);
        }
    } else {
        rootStyle.removeProperty('--k-all-grad');
        if (document.body) delete document.body.dataset.allN;
        for (let i = 0; i < 8; i++) rootStyle.removeProperty(`--ka${i}`);
    }
}

function validateKaraokeData(raw) {
    const out = Object.create(null);
    const songs = raw && typeof raw === 'object' ? sanitizePlainObject(raw).songs : null;
    if (!songs || typeof songs !== 'object') return out;
    for (const [key, entry] of Object.entries(songs)) {
        if (!entry || typeof entry !== 'object' || !Array.isArray(entry.lines)) {
            console.warn('Karaoke entry rejected:', key);
            continue;
        }
        const lines = [];
        for (const r of entry.lines) {
            const from = Number(r && r.from);
            const to = Number(r && r.to);
            if (Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from && KARAOKE_SINGERS.includes(r.singer)) {
                lines.push({ from, to, singer: r.singer });
            } else {
                console.warn('Karaoke line range rejected in', key, r);
            }
        }
        const curves = Object.create(null);
        if (entry.curves && typeof entry.curves === 'object') {
            for (const [cueKey, pts] of Object.entries(sanitizePlainObject(entry.curves))) {
                const cueNum = Number(cueKey);
                if (!Number.isInteger(cueNum) || cueNum < 1 || !Array.isArray(pts) || pts.length < 8 || pts.length > 64) continue;
                const clean = [];
                let prev = 0;
                let valid = true;
                for (let i = 0; i < pts.length; i++) {
                    const v = Number(pts[i]);
                    if (!Number.isFinite(v)) { valid = false; break; }
                    const clamped = Math.max(prev, Math.min(100, Math.round(v)));
                    clean.push(clamped);
                    prev = clamped;
                }
                if (valid) curves[cueNum] = clean;
            }
        }
        out[key] = { lines, curves };
    }
    return out;
}

async function loadKaraokeData() {
    try {
        const res = await fetch('karaoke.json');
        if (!res.ok) return;
        const parsed = validateKaraokeData(await res.json());
        karaokeMap = { ...parsed, ...karaokeMap };
    } catch (err) {
        console.warn('Karaoke data load failed:', err);
    }
}

function resolveKaraokeSong(song) {
    const candidates = [song && song.rawMusicFile, song && song.musicFile, song && song.subtitle && song.subtitle.ja];
    karaokeSong = null;
    for (const key of candidates) {
        if (key && Object.prototype.hasOwnProperty.call(karaokeMap, key)) {
            karaokeSong = karaokeMap[key];
            break;
        }
    }
    applyKaraokeState();
}

function singerForCue(cueNo) {
    if (!karaokeSong) return 'n';
    for (const r of karaokeSong.lines) {
        if (cueNo >= r.from && cueNo <= r.to) return r.singer;
    }
    return 'n';
}

function isKaraokeLive() {
    if (!isKaraokeWipe || !isSubtitleVisible || isWallpaperPaused) return false;
    return Boolean((leftSubLang && hasCues(currentSubtitles[leftSubLang])) || (rightSubLang && hasCues(currentSubtitles[rightSubLang])));
}

function applyKaraokeState() {
    document.body.classList.toggle('karaoke-singer', isSingerColors);
}

function computeWordTimingProgress(wordTimings, nowSec) {
    if (!Array.isArray(wordTimings) || wordTimings.length < 2) return null;
    if (nowSec <= wordTimings[0].t) return Math.max(0, Math.min(1, wordTimings[0].pct / 100));
    const last = wordTimings[wordTimings.length - 1];
    if (nowSec >= last.t) return Math.max(0, Math.min(1, last.pct / 100));
    for (let i = 1; i < wordTimings.length; i++) {
        const a = wordTimings[i - 1];
        const b = wordTimings[i];
        if (nowSec <= b.t) {
            const span = b.t - a.t;
            const frac = span > 1e-4 ? (nowSec - a.t) / span : 1;
            const pct = a.pct + (b.pct - a.pct) * Math.max(0, Math.min(1, frac));
            return Math.max(0, Math.min(1, pct / 100));
        }
    }
    return Math.max(0, Math.min(1, last.pct / 100));
}

function computeKaraokeProgress(cueNo, s, e, nowSec, wordTimings = null) {
    if (Array.isArray(wordTimings) && wordTimings.length >= 2) {
        const wtProg = computeWordTimingProgress(wordTimings, nowSec);
        if (wtProg !== null) return wtProg;
    }
    const dur = Math.max(0.05, e - s);
    const u = Math.min(1, Math.max(0, (nowSec - s) / dur));
    const curve = karaokeSong && karaokeSong.curves ? karaokeSong.curves[cueNo] : null;
    if (Array.isArray(curve) && curve.length >= 8) {
        const n = curve.length;
        const pos = u * n;
        const seg = Math.min(n - 1, Math.floor(pos));
        const frac = pos - seg;
        const p0 = seg === 0 ? 0 : (curve[seg - 1] / 100);
        const p1 = curve[seg] / 100;
        return Math.min(1, Math.max(0, p0 + (p1 - p0) * frac));
    }
    // Phrase-paced fallback curve for unmapped/custom SRT cues (avoids robotic linear sweep)
    const span = Math.max(0.05, dur * 0.92);
    const uSpan = Math.min(1, Math.max(0, (nowSec - s) / span));
    return 0.25 * uSpan + 0.75 * (uSpan * uSpan * (3 - 2 * uSpan));
}

function syncRubyKaraokeGeometry(kEl, force = false) {
    if (!kEl || (!force && kEl.dataset.rtMeasured === '1')) return;
    if (document.body?.classList.contains('hide-furigana')) return;
    const rts = kEl.querySelectorAll('rt');
    if (rts.length === 0) {
        kEl.dataset.rtMeasured = '1';
        return;
    }
    const kr = kEl.getBoundingClientRect();
    if (kr.width < 1) return;
    let allMeasured = true;
    rts.forEach((rt) => {
        const rr = rt.getBoundingClientRect();
        if (rr.width < 0.5) {
            allMeasured = false;
            return;
        }
        const denom = kr.width - rr.width;
        const bw = (kr.width / rr.width) * 100;
        const bx = Math.abs(denom) >= 1 ? ((rr.left - kr.left) / denom) * 100 : 0;
        rt.style.setProperty('--rt-bw', `${bw.toFixed(3)}%`);
        rt.style.setProperty('--rt-bx', `${bx.toFixed(3)}%`);
    });
    if (allMeasured) {
        kEl.dataset.rtMeasured = '1';
    }
}

function resolveRenderedWordTimings(kEl, wordTimings) {
    if (!kEl || !Array.isArray(wordTimings) || wordTimings.length < 2) return wordTimings;
    if (kEl._pxWordTimings) return kEl._pxWordTimings;
    try {
        if (kEl.querySelector('br')) return wordTimings;
        const kr = kEl.getBoundingClientRect();
        if (!kr || kr.width < 1) return wordTimings;
        if (!Number.isFinite(wordTimings[0]?.visOffset)) return wordTimings;
        const segs = [];
        let totalChars = 0;
        const walk = (node) => {
            if (node.nodeType === 3) {
                const len = node.nodeValue.length;
                if (len > 0) {
                    segs.push({ node, start: totalChars, end: totalChars + len });
                    totalChars += len;
                }
            } else if (node.nodeType === 1 && node.nodeName !== 'RT' && node.nodeName !== 'RP') {
                for (const child of node.childNodes) walk(child);
            }
        };
        walk(kEl);
        if (totalChars <= 0 || segs.length === 0) return wordTimings;
        const range = document.createRange();
        let lastPct = 0;
        const mapped = wordTimings.map((pt) => {
            const vo = Number(pt.visOffset);
            let pxPct = pt.pct;
            if (Number.isFinite(vo)) {
                if (vo <= 0) {
                    pxPct = 0;
                } else if (vo >= totalChars) {
                    pxPct = 100;
                } else {
                    const seg = segs.find((s) => vo <= s.end) || segs[segs.length - 1];
                    const localOff = Math.max(0, Math.min(seg.node.nodeValue.length, vo - seg.start));
                    range.setStart(kEl, 0);
                    range.setEnd(seg.node, localOff);
                    const rr = range.getBoundingClientRect();
                    if (rr && Number.isFinite(rr.right)) {
                        pxPct = ((rr.right - kr.left) / kr.width) * 100;
                    }
                }
            }
            const clamped = Math.max(lastPct, Math.min(100, pxPct));
            lastPct = clamped;
            return { t: pt.t, pct: clamped };
        });
        kEl._pxWordTimings = mapped;
        return mapped;
    } catch {
        return wordTimings;
    }
}

function resetRubyKaraokeMeasurements() {
    document.querySelectorAll('#subtitle-widget .sub-text-container .k').forEach((el) => {
        delete el.dataset.rtMeasured;
        delete el._pxWordTimings;
    });
}

function applyKaraokeFrame(nowSec) {
    const nodes = document.querySelectorAll('#subtitle-widget .sub-text-container .k');
    const live = isKaraokeLive();
    nodes.forEach((el) => {
        const cueNo = Number(el.dataset.n);
        const s = Number(el.dataset.s);
        const e = Number(el.dataset.e);
        const mappedSinger = karaokeSong ? singerForCue(cueNo) : 'n';
        const singer = mappedSinger !== 'n' ? mappedSinger : (el.dataset.singer || 'n');
        if (el.dataset.singer !== singer) el.dataset.singer = singer;
        const isCueLive = live && nowSec >= s;
        el.classList.toggle('k-live', isCueLive);
        syncRubyKaraokeGeometry(el);
        if (isCueLive) {
            const langEl = el.closest('[data-sub-lang]');
            const sideLang = langEl ? langEl.dataset.subLang : (el.closest('#subtitle-container-right') ? rightSubLang : leftSubLang);
            const sideCues = sideLang ? currentSubtitles?.[sideLang] : null;
            const cueObj = Array.isArray(sideCues) ? sideCues.find((c) => c.cueNo === cueNo) : null;
            const resolvedWt = resolveRenderedWordTimings(el, cueObj?.wordTimings || null);
            const p = computeKaraokeProgress(cueNo, s, e, nowSec, resolvedWt);
            el.style.setProperty('--kp', `${(p * 100).toFixed(1)}%`);
        }
    });
}

const KARAOKE_SYNC_LEAD_SEC = 0.065;

function getLiveKaraokeTimeSec() {
    if (!audio) return 0;
    const base = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    return (isPlaying && !audio.paused) ? (base + KARAOKE_SYNC_LEAD_SEC * Math.max(0.25, playbackRate)) : base;
}

function karaokeLoop(ts) {
    karaokeRafId = null;
    if (!isPlaying || !isKaraokeLive()) return;
    const minInterval = performanceMode === 'efficient' ? 1000 / 15 : 0;
    if (ts - karaokeLastTs >= minInterval) {
        karaokeLastTs = ts;
        const liveSec = getLiveKaraokeTimeSec();
        if (isSubtitleVisible) syncSubtitles(liveSec, false);
        applyKaraokeFrame(liveSec);
    }
    karaokeRafId = requestAnimationFrame(karaokeLoop);
}

function refreshKaraokeLoop() {
    if (karaokeRafId) {
        cancelAnimationFrame(karaokeRafId);
        karaokeRafId = null;
    }
    applyKaraokeFrame(getLiveKaraokeTimeSec());
    if (isPlaying && isKaraokeLive()) {
        karaokeRafId = requestAnimationFrame(karaokeLoop);
    }
}

function queueKaraokeApply() {
    if (karaokeApplyQueued) return;
    karaokeApplyQueued = true;
    requestAnimationFrame(() => {
        karaokeApplyQueued = false;
        applyKaraokeFrame(getLiveKaraokeTimeSec());
    });
}

if (subtitleWidget) {
    new MutationObserver(queueKaraokeApply).observe(subtitleWidget, { childList: true, subtree: true });
}

chkKaraokeWipe?.addEventListener('change', (e) => {
    isKaraokeWipe = e.target.checked;
    refreshSubtitleScheduler();
    saveState();
});

chkSingerColors?.addEventListener('change', (e) => {
    isSingerColors = e.target.checked;
    applyKaraokeState();
    saveState();
});

const karaokeDataReady = loadKaraokeData().then(() => {
    resolveKaraokeSong(playlist[currentIndex]);
    updateDynamicAllSingerGradient();
    refreshKaraokeLoop();
});

window.captureStateSnapshot = captureStateSnapshot;
window.captureStateObject = captureStateSnapshot;
window.applyStateObject = applyStateObject;
window.applyStateSnapshot = applyStateObject;

function applyFuriganaState() {
    const shouldHide = !isShowFurigana;
    if (shouldHide) {
        document.body.classList.add('hide-furigana');
    } else {
        document.body.classList.remove('hide-furigana');
    }
    if (chkShowFurigana) {
        chkShowFurigana.checked = !shouldHide;
    }
    resetRubyKaraokeMeasurements();
    queueKaraokeApply();
}

chkShowFurigana?.addEventListener('change', (e) => {
    isShowFurigana = e.target.checked;
    applyFuriganaState();
    saveState();
});

const EMPTY_STACKED_HTML = '<div class="sub-line sub-ja"></div><div class="sub-line sub-romaji"></div>';
const hasCues = (arr) => Array.isArray(arr) && arr.length > 0;

function clearSubtitleSide(containerId, sideKey) {
    const state = window.subState[sideKey];
    if (state) {
        clearTimeout(state.timeout);
        state.timeout = null;
        if (state.upcomingEl) {
            state.upcomingEl.remove();
            state.upcomingEl = null;
        }
        state.currentIdx = -1;
        state.nextIdx = -1;
        state.mode = 'sub-mode-empty';
    }
    const container = document.getElementById(containerId);
    if (container) {
        delete container.dataset.subLang;
        container.innerHTML = '<div class="current-sub thin-font"></div><div class="next-sub thin-font"></div>';
        container.className = 'sub-text-container sub-mode-empty';
    }
}

async function updateSubtitlesData() {
    const seq = ++subtitleLoadSeq;
    const song = playlist[currentIndex];

    currentSubtitles = { ja: null, romaji: null, en: null, ko: null, zh: null, id: null };
    clearSubtitleSide('subtitle-container-left', 'left');
    clearSubtitleSide('subtitle-container-right', 'right');
    if (!song) return;

    resolveKaraokeSong(song);

    if (!isSubtitleVisible) return;

    const results = Object.create(null);
    const loads = [];
    let hasSpecificSub = false;
    for (const lang of SUB_LANGS) {
        results[lang] = null;
        const path = (leftSubLang === lang || rightSubLang === lang) ? (song.subtitle?.[lang] || '') : '';
        if (path) {
            hasSpecificSub = true;
            loads.push(fetchSubtitles(path, lang).then((cues) => { results[lang] = cues; }));
        }
    }
    if (!hasSpecificSub && song.genericSubtitle) {
        const targetLang = leftSubLang || rightSubLang;
        if (targetLang) {
            loads.push(fetchSubtitles(song.genericSubtitle, targetLang).then((cues) => { results[targetLang] = cues; }));
        }
    }
    await Promise.all(loads);

    if (seq !== subtitleLoadSeq || playlist[currentIndex] !== song || !isSubtitleVisible) {
        return;
    }

    currentSubtitles = {
        ja: results.ja,
        romaji: results.romaji,
        en: results.en,
        ko: results.ko,
        zh: results.zh,
        id: results.id
    };
    updateDynamicAllSingerGradient();
    applySubtitleUI();
    syncSubtitles(audio.currentTime, true);
    refreshSubtitleScheduler();
}

function applySubtitleUI() {
    const buttons = document.querySelectorAll('.sub-controls .sub-btn[data-side][data-lang]');
    const sideLeft = document.getElementById('sub-side-left');
    const sideRight = document.getElementById('sub-side-right');
    const divider = document.getElementById('sub-divider');

    if (!buttons.length || !subtitleWidget) return;

    buttons.forEach((btn) => {
        const { side, lang } = btn.dataset;
        const isLeft = side === 'left';
        const isActive = isLeft ? leftSubLang === lang : rightSubLang === lang;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
        btn.disabled = isLeft ? rightSubLang === lang : leftSubLang === lang;
    });

    const stateCode = (leftSubLang ? 1 : 0) + (rightSubLang ? 1 : 0);
    subtitleWidget.setAttribute('data-sub-state', stateCode.toString());
    subtitleWidget.setAttribute('data-sub-layout', subLayout);

    // Show Stack | Split toggle whenever both Left and Right slots are active
    const subLayoutControls = document.getElementById('sub-layout-controls');
    if (subLayoutControls) subLayoutControls.style.display = stateCode === 2 ? 'flex' : 'none';

    document.querySelectorAll('.sub-layout-btn').forEach((btn) => {
        const isActive = btn.dataset.layout === subLayout;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });

    if (subLayout === 'stacked') {
        if (sideLeft) sideLeft.style.display = 'flex';
        if (sideRight) sideRight.style.display = 'none';
        if (divider) divider.style.display = 'none';
        if (stateCode === 2) {
            const currEl = sideLeft ? sideLeft.querySelector('.current-sub') : null;
            if (currEl && !currEl.querySelector('.sub-ja')) {
                currEl.innerHTML = EMPTY_STACKED_HTML;
            }
            const nextEl = sideLeft ? sideLeft.querySelector('.next-sub') : null;
            if (nextEl && !nextEl.querySelector('.sub-ja')) {
                nextEl.innerHTML = EMPTY_STACKED_HTML;
            }
        }
    } else {
        if (stateCode === 0) {
            if (sideLeft) sideLeft.style.display = 'flex';
            if (sideRight) sideRight.style.display = 'none';
            if (divider) divider.style.display = 'none';
        } else if (stateCode === 2) {
            if (sideLeft) sideLeft.style.display = 'flex';
            if (sideRight) sideRight.style.display = 'flex';
            if (divider) divider.style.display = 'block';
        } else if (leftSubLang) {
            if (sideLeft) sideLeft.style.display = 'flex';
            if (sideRight) sideRight.style.display = 'none';
            if (divider) divider.style.display = 'none';
        } else {
            if (sideLeft) sideLeft.style.display = 'none';
            if (sideRight) sideRight.style.display = 'flex';
            if (divider) divider.style.display = 'none';
        }
    }
    resetRubyKaraokeMeasurements();
    queueKaraokeApply();
}

function syncSubtitles(nowSec, immediate = false) {
    if (!isSubtitleVisible) return;

    if (subLayout === 'stacked' && leftSubLang && rightSubLang && hasCues(currentSubtitles[leftSubLang])) {
        const cuesJa = currentSubtitles[leftSubLang];
        const cuesRo = hasCues(currentSubtitles[rightSubLang]) ? currentSubtitles[rightSubLang] : [];
        const container = document.getElementById('subtitle-container-left');
        if (!container) return;

        const currEl = container.querySelector('.current-sub');
        const nextEl = container.querySelector('.next-sub');
        if (!currEl || !nextEl) return;
        delete container.dataset.subLang;

        let currIdx = -1;
        for (let i = cuesJa.length - 1; i >= 0; i--) {
            if (nowSec >= cuesJa[i].start && nowSec < cuesJa[i].end) {
                currIdx = i;
                break;
            }
        }
        const nextIdx = cuesJa.findIndex((c) => c.start > nowSec);
        const currCueJa = currIdx !== -1 ? cuesJa[currIdx] : null;
        const nextCueJa = nextIdx !== -1 ? cuesJa[nextIdx] : null;

        const currCueRo = currCueJa
            ? ((cuesRo[currIdx] && nowSec >= cuesRo[currIdx].start && nowSec < cuesRo[currIdx].end)
                ? cuesRo[currIdx]
                : (cuesRo.find((c) => nowSec >= c.start && nowSec < c.end) || null))
            : null;
        const nextCueRo = nextCueJa
            ? ((cuesRo[nextIdx] && cuesRo[nextIdx].end > nextCueJa.start && cuesRo[nextIdx].start < nextCueJa.end)
                ? cuesRo[nextIdx]
                : (cuesRo.find((c) => c.end > nextCueJa.start && c.start < nextCueJa.end) || null))
            : null;

        let currText = '';
        let nextText = '';
        let hasCurr = false;
        let hasNext = false;
        let modeClass = 'sub-mode-empty';

        if (currCueJa) {
            const jaLangAttr = ` data-sub-lang="${escapeHtml(leftSubLang)}"`;
            const roLangAttr = ` data-sub-lang="${escapeHtml(rightSubLang)}"`;
            const jaLine = `<div class="sub-line sub-ja"${jaLangAttr}>${currCueJa.text}</div>`;
            const roLineText = currCueRo ? currCueRo.text : '';
            const roLine = roLineText ? `<div class="sub-line sub-romaji"${roLangAttr}>${roLineText}</div>` : '';
            currText = `${jaLine}${roLine}`;
            hasCurr = true;

            if (nextCueJa && (nextCueJa.start - currCueJa.end) < 5) {
                const nextJaLine = `<div class="sub-line sub-ja"${jaLangAttr}>${nextCueJa.text}</div>`;
                const nextRoLineText = nextCueRo ? nextCueRo.text : '';
                const nextRoLine = nextRoLineText ? `<div class="sub-line sub-romaji"${roLangAttr}>${nextRoLineText}</div>` : '';
                nextText = `${nextJaLine}${nextRoLine}`;
                hasNext = true;
                modeClass = 'sub-mode-normal';
            } else {
                modeClass = 'sub-mode-centered';
            }
        } else if (nextCueJa && (nextCueJa.start - nowSec) < 5) {
            const nextJaLine = `<div class="sub-line sub-ja" data-sub-lang="${escapeHtml(leftSubLang)}">${nextCueJa.text}</div>`;
            const nextRoLineText = nextCueRo ? nextCueRo.text : '';
            const nextRoLine = nextRoLineText ? `<div class="sub-line sub-romaji" data-sub-lang="${escapeHtml(rightSubLang)}">${nextRoLineText}</div>` : '';
            nextText = `${nextJaLine}${nextRoLine}`;
            hasNext = true;
            modeClass = 'sub-mode-gap';
        }

        const finalCurrHtml = hasCurr ? currText : EMPTY_STACKED_HTML;
        const finalNextHtml = hasNext ? nextText : EMPTY_STACKED_HTML;
        const effectiveNextIdx = hasNext ? nextIdx : -1;

        const state = window.subState.left;
        if (
            !immediate &&
            state.currentIdx === currIdx &&
            state.nextIdx === effectiveNextIdx &&
            state.mode === modeClass &&
            state.currHtml === finalCurrHtml &&
            state.nextHtml === finalNextHtml
        ) {
            return;
        }
        state.currHtml = finalCurrHtml;
        state.nextHtml = finalNextHtml;

        clearTimeout(state.timeout);
        state.timeout = null;
        if (immediate) {
            if (state.upcomingEl) {
                state.upcomingEl.remove();
                state.upcomingEl = null;
            }
            currEl.style.setProperty('transition', 'none', 'important');
            nextEl.style.setProperty('transition', 'none', 'important');
            currEl.innerHTML = finalCurrHtml;
            nextEl.innerHTML = finalNextHtml;
            container.className = `sub-text-container ${modeClass}`;
            state.currentIdx = currIdx;
            state.nextIdx = effectiveNextIdx;
            state.mode = modeClass;
            void container.offsetWidth;
            currEl.style.removeProperty('transition');
            nextEl.style.removeProperty('transition');
            clearSubtitleSide('subtitle-container-right', 'right');
            applyKaraokeFrame(nowSec);
            return;
        }

        if (state.upcomingEl) {
            currEl.style.setProperty('transition', 'none', 'important');
            nextEl.style.setProperty('transition', 'none', 'important');
            currEl.innerHTML = nextEl.innerHTML;
            nextEl.innerHTML = state.upcomingEl.innerHTML;
            state.upcomingEl.remove();
            state.upcomingEl = null;
            container.className = `sub-text-container ${state.mode || 'sub-mode-empty'}`;
            void container.offsetWidth;
            currEl.style.removeProperty('transition');
            nextEl.style.removeProperty('transition');
        }

        const isRollingAdvance = hasCurr && currIdx !== -1 && currIdx === state.nextIdx;
        let animDur = 0.4;
        if (currCueJa) {
            const dur = currCueJa.end - currCueJa.start;
            const gapDur = nextCueJa ? (nextCueJa.start - currCueJa.start) : dur;
            const minSpan = Math.min(dur, gapDur);
            if (minSpan < 0.8) animDur = Math.max(0.05, minSpan * 0.4);
        } else if (nextCueJa) {
            const waitDur = nextCueJa.start - nowSec;
            if (waitDur < 0.5) animDur = Math.max(0.05, waitDur * 0.4);
        }

        if (isRollingAdvance) {
            const upcoming = document.createElement('div');
            upcoming.className = 'upcoming-sub thin-font';
            upcoming.innerHTML = finalNextHtml;
            upcoming.style.cssText = 'transition:none!important;transform:translateY(100%) scale(0.75)!important;opacity:0!important;';
            container.appendChild(upcoming);
            state.upcomingEl = upcoming;

            const targetClass = modeClass === 'sub-mode-centered' ? 'target-centered' : 'target-normal';
            container.className = `sub-text-container ${state.mode} rolling-up ${targetClass}`;

            if (animDur !== 0.4) {
                const tr = `transform ${animDur}s cubic-bezier(0.25, 0.8, 0.25, 1), opacity ${animDur}s cubic-bezier(0.25, 0.8, 0.25, 1), filter ${animDur}s ease`;
                currEl.style.transition = tr;
                nextEl.style.transition = tr;
            }
            void container.offsetWidth;

            const hideUpcoming = modeClass === 'sub-mode-centered' || modeClass === 'sub-mode-empty';
            const blurVal = performanceMode === 'power' ? (hideUpcoming ? 'blur(0.2vh)' : 'blur(0.1vh)') : 'none';
            upcoming.style.cssText = `transition: transform ${animDur}s cubic-bezier(0.25, 0.8, 0.25, 1), opacity ${animDur}s cubic-bezier(0.25, 0.8, 0.25, 1), filter ${animDur}s ease !important; transform: ${hideUpcoming ? 'translateY(100%) scale(0.75)' : 'translateY(calc(14% + 0.25vh)) scale(0.75)'} !important; opacity: ${hideUpcoming ? '0' : '0.7'} !important; filter: ${blurVal} !important;`;

            state.timeout = setTimeout(() => {
                state.timeout = null;
                currEl.style.setProperty('transition', 'none', 'important');
                nextEl.style.setProperty('transition', 'none', 'important');
                currEl.innerHTML = finalCurrHtml;
                nextEl.innerHTML = finalNextHtml;
                container.className = `sub-text-container ${modeClass}`;
                if (state.upcomingEl) {
                    state.upcomingEl.remove();
                    state.upcomingEl = null;
                }
                applyKaraokeFrame(getLiveKaraokeTimeSec());
                void container.offsetWidth;
                requestAnimationFrame(() => {
                    currEl.style.removeProperty('transition');
                    nextEl.style.removeProperty('transition');
                });
            }, animDur * 1000);
        } else {
            let needsReflow = false;
            if (hasCurr && currEl.innerHTML !== currText) currEl.innerHTML = currText;
            if (hasNext && nextEl.innerHTML !== nextText) nextEl.innerHTML = nextText;

            if (state.currentIdx === -1 && currIdx !== -1) {
                currEl.style.cssText = 'transition:none; transform:translateY(100%) scale(1); opacity:0;';
                needsReflow = true;
            }
            if (state.nextIdx === -1 && effectiveNextIdx !== -1) {
                nextEl.style.cssText = 'transition:none; transform:translateY(100%) scale(0.75); opacity:0;';
                needsReflow = true;
            }
            if (needsReflow) {
                void container.offsetWidth;
                currEl.style.cssText = nextEl.style.cssText = '';
            }

            container.className = `sub-text-container ${modeClass}`;
            state.timeout = setTimeout(() => {
                state.timeout = null;
                if (!hasCurr) currEl.innerHTML = EMPTY_STACKED_HTML;
                if (!hasNext) nextEl.innerHTML = EMPTY_STACKED_HTML;
            }, animDur * 1000);
        }

        state.currentIdx = currIdx;
        state.nextIdx = effectiveNextIdx;
        state.mode = modeClass;

        applyKaraokeFrame(nowSec);
        clearSubtitleSide('subtitle-container-right', 'right');
        return;
    }

    const updateSide = (lang, containerId, sideKey) => {
        const container = document.getElementById(containerId);
        if (!container || !lang) return;

        if (!hasCues(currentSubtitles[lang])) {
            clearSubtitleSide(containerId, sideKey);
            return;
        }

        const currEl = container.querySelector('.current-sub');
        const nextEl = container.querySelector('.next-sub');
        if (!currEl || !nextEl) return;
        container.dataset.subLang = lang;

        const cues = currentSubtitles[lang];
        let currIdx = -1;
        for (let i = cues.length - 1; i >= 0; i--) {
            if (nowSec >= cues[i].start && nowSec < cues[i].end) {
                currIdx = i;
                break;
            }
        }
        const nextIdx = cues.findIndex((c) => c.start > nowSec);
        const currCue = currIdx !== -1 ? cues[currIdx] : null;
        const nextCue = nextIdx !== -1 ? cues[nextIdx] : null;

        let currText = '';
        let nextText = '';
        let modeClass = 'sub-mode-empty';

        if (currCue) {
            currText = currCue.text;
            if (nextCue && (nextCue.start - currCue.end) < 5) {
                nextText = nextCue.text;
                modeClass = 'sub-mode-normal';
            } else {
                modeClass = 'sub-mode-centered';
            }
        } else if (nextCue && (nextCue.start - nowSec) < 5) {
            nextText = nextCue.text;
            modeClass = 'sub-mode-gap';
        }

        const effectiveNextIdx = nextText !== '' ? nextIdx : -1;
        const state = window.subState[sideKey];
        if (!immediate && state.currentIdx === currIdx && state.nextIdx === effectiveNextIdx && state.mode === modeClass) {
            return;
        }

        clearTimeout(state.timeout);
        state.timeout = null;
        if (immediate) {
            if (state.upcomingEl) {
                state.upcomingEl.remove();
                state.upcomingEl = null;
            }
            currEl.style.setProperty('transition', 'none', 'important');
            nextEl.style.setProperty('transition', 'none', 'important');
            currEl.innerHTML = currText;
            nextEl.innerHTML = nextText;
            container.className = `sub-text-container ${modeClass}`;
            state.currentIdx = currIdx;
            state.nextIdx = effectiveNextIdx;
            state.mode = modeClass;
            void container.offsetWidth;
            currEl.style.removeProperty('transition');
            nextEl.style.removeProperty('transition');
            applyKaraokeFrame(nowSec);
            return;
        }

        if (state.upcomingEl) {
            currEl.style.setProperty('transition', 'none', 'important');
            nextEl.style.setProperty('transition', 'none', 'important');
            currEl.innerHTML = nextEl.innerHTML;
            nextEl.innerHTML = state.upcomingEl.innerHTML;
            state.upcomingEl.remove();
            state.upcomingEl = null;
            container.className = `sub-text-container ${state.mode || 'sub-mode-empty'}`;
            void container.offsetWidth;
            currEl.style.removeProperty('transition');
            nextEl.style.removeProperty('transition');
        }

        const isRollingAdvance = currText !== '' && currIdx !== -1 && currIdx === state.nextIdx;
        let animDur = 0.4;
        if (currCue) {
            const dur = currCue.end - currCue.start;
            const gapDur = nextCue ? (nextCue.start - currCue.start) : dur;
            const minSpan = Math.min(dur, gapDur);
            if (minSpan < 0.8) animDur = Math.max(0.05, minSpan * 0.4);
        } else if (nextCue) {
            const waitDur = nextCue.start - nowSec;
            if (waitDur < 0.5) animDur = Math.max(0.05, waitDur * 0.4);
        }

        if (isRollingAdvance) {
            const upcoming = document.createElement('div');
            upcoming.className = 'upcoming-sub thin-font';
            upcoming.innerHTML = nextText;
            upcoming.style.cssText = 'transition:none!important;transform:translateY(100%) scale(0.75)!important;opacity:0!important;';
            container.appendChild(upcoming);
            state.upcomingEl = upcoming;

            const targetClass = modeClass === 'sub-mode-centered' ? 'target-centered' : 'target-normal';
            container.className = `sub-text-container ${state.mode} rolling-up ${targetClass}`;

            if (animDur !== 0.4) {
                const tr = `transform ${animDur}s cubic-bezier(0.25, 0.8, 0.25, 1), opacity ${animDur}s cubic-bezier(0.25, 0.8, 0.25, 1), filter ${animDur}s ease`;
                currEl.style.transition = tr;
                nextEl.style.transition = tr;
            }
            void container.offsetWidth;

            const hideUpcoming = modeClass === 'sub-mode-centered' || modeClass === 'sub-mode-empty';
            const blurVal = performanceMode === 'power' ? (hideUpcoming ? 'blur(0.2vh)' : 'blur(0.1vh)') : 'none';
            upcoming.style.cssText = `transition: transform ${animDur}s cubic-bezier(0.25, 0.8, 0.25, 1), opacity ${animDur}s cubic-bezier(0.25, 0.8, 0.25, 1), filter ${animDur}s ease !important; transform: ${hideUpcoming ? 'translateY(100%) scale(0.75)' : 'translateY(calc(14% + 0.25vh)) scale(0.75)'} !important; opacity: ${hideUpcoming ? '0' : '0.7'} !important; filter: ${blurVal} !important;`;

            state.timeout = setTimeout(() => {
                state.timeout = null;
                currEl.style.setProperty('transition', 'none', 'important');
                nextEl.style.setProperty('transition', 'none', 'important');
                currEl.innerHTML = currText;
                nextEl.innerHTML = nextText;
                container.className = `sub-text-container ${modeClass}`;
                if (state.upcomingEl) {
                    state.upcomingEl.remove();
                    state.upcomingEl = null;
                }
                applyKaraokeFrame(getLiveKaraokeTimeSec());
                void container.offsetWidth;
                requestAnimationFrame(() => {
                    currEl.style.removeProperty('transition');
                    nextEl.style.removeProperty('transition');
                });
            }, animDur * 1000);
        } else {
            let needsReflow = false;
            if (currText !== '' && currEl.innerHTML !== currText) currEl.innerHTML = currText;
            if (nextText !== '' && nextEl.innerHTML !== nextText) nextEl.innerHTML = nextText;

            if (state.currentIdx === -1 && currIdx !== -1) {
                currEl.style.cssText = 'transition:none; transform:translateY(100%) scale(1); opacity:0;';
                needsReflow = true;
            }
            if (state.nextIdx === -1 && effectiveNextIdx !== -1) {
                nextEl.style.cssText = 'transition:none; transform:translateY(100%) scale(0.75); opacity:0;';
                needsReflow = true;
            }
            if (needsReflow) {
                void container.offsetWidth;
                currEl.style.cssText = nextEl.style.cssText = '';
            }

            container.className = `sub-text-container ${modeClass}`;
            state.timeout = setTimeout(() => {
                state.timeout = null;
                if (currText === '') currEl.innerHTML = '';
                if (nextText === '') nextEl.innerHTML = '';
            }, animDur * 1000);
        }

        state.currentIdx = currIdx;
        state.nextIdx = effectiveNextIdx;
        state.mode = modeClass;
        applyKaraokeFrame(nowSec);
    };

    if (subLayout === 'stacked') {
        const activeLang = (hasCues(currentSubtitles[leftSubLang]) ? leftSubLang : null)
            || (hasCues(currentSubtitles[rightSubLang]) ? rightSubLang : null)
            || leftSubLang
            || rightSubLang;
        if (activeLang) {
            updateSide(activeLang, 'subtitle-container-left', 'left');
        } else {
            clearSubtitleSide('subtitle-container-left', 'left');
        }
        clearSubtitleSide('subtitle-container-right', 'right');
    } else {
        if (leftSubLang) updateSide(leftSubLang, 'subtitle-container-left', 'left');
        else clearSubtitleSide('subtitle-container-left', 'left');
        if (rightSubLang) updateSide(rightSubLang, 'subtitle-container-right', 'right');
        else clearSubtitleSide('subtitle-container-right', 'right');
    }
}

function getNextCueBoundarySec(nowSec) {
    let minBoundary = Infinity;
    [leftSubLang, rightSubLang].forEach((lang) => {
        if (!lang || !currentSubtitles[lang]) return;
        for (const cue of currentSubtitles[lang]) {
            if (cue.start > nowSec && cue.start < minBoundary) minBoundary = cue.start;
            if (cue.end > nowSec && cue.end < minBoundary) minBoundary = cue.end;
            if (cue.start > nowSec) {
                // Also account for the 5-second pre-gap reveal threshold
                const preGapAt = cue.start - 5;
                if (preGapAt > nowSec && preGapAt < minBoundary) minBoundary = preGapAt;
                break;
            }
        }
    });
    return minBoundary;
}

function scheduleNextSubtitleCue(nowSec) {
    clearTimeout(subNextCueTimer);
    subNextCueTimer = null;
    if (!isPlaying || isDragging || !isSubtitleVisible || isWallpaperPaused || (!leftSubLang && !rightSubLang)) {
        return;
    }
    if (performanceMode === 'power' && (subRafId || karaokeRafId)) {
        return;
    }
    const nextSec = getNextCueBoundarySec(nowSec);
    if (!Number.isFinite(nextSec)) return;
    const delayMs = Math.max(16, ((nextSec - nowSec) / Math.max(0.25, playbackRate)) * 1000 + 8);
    subNextCueTimer = setTimeout(() => {
        if (isPlaying && isSubtitleVisible && !isWallpaperPaused) {
            const t = getLiveKaraokeTimeSec();
            syncSubtitles(t, false);
            scheduleNextSubtitleCue(t);
        }
    }, Math.min(delayMs, 30000));
}

function preciseSubtitleSync() {
    if (performanceMode !== 'power' || !isPlaying || isDragging || !isSubtitleVisible || isWallpaperPaused || (!leftSubLang && !rightSubLang)) {
        subRafId = null;
        return;
    }
    if (karaokeRafId) {
        subRafId = null;
        return;
    }
    syncSubtitles(getLiveKaraokeTimeSec(), false);
    subRafId = requestAnimationFrame(preciseSubtitleSync);
}

function refreshSubtitleScheduler() {
    refreshKaraokeLoop();
    clearTimeout(subNextCueTimer);
    subNextCueTimer = null;
    if (subRafId) {
        cancelAnimationFrame(subRafId);
        subRafId = null;
    }
    if (!isPlaying || !isSubtitleVisible || isWallpaperPaused || (!leftSubLang && !rightSubLang)) {
        return;
    }
    if (performanceMode === 'power') {
        if (!karaokeRafId) {
            subRafId = requestAnimationFrame(preciseSubtitleSync);
        }
    } else {
        const liveT = getLiveKaraokeTimeSec();
        syncSubtitles(liveT, false);
        scheduleNextSubtitleCue(liveT);
    }
}

document.querySelectorAll('.sub-controls .sub-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
        const { side, lang } = e.currentTarget.dataset;
        if (!SUB_LANGS.includes(lang)) return;
        if (side === 'left' && rightSubLang !== lang) leftSubLang = leftSubLang === lang ? null : lang;
        else if (side === 'right' && leftSubLang !== lang) rightSubLang = rightSubLang === lang ? null : lang;
        preferredLeftSubLang = leftSubLang;
        preferredRightSubLang = rightSubLang;
        saveState();
        applySubtitleUI();
        updateSubtitlesData();
        if (e.detail > 0) { try { e.currentTarget.blur(); } catch {} }
    });
});

document.querySelectorAll('.sub-layout-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
        const layout = e.currentTarget.dataset.layout;
        if (layout === 'stacked' || layout === 'side-by-side') {
            subLayout = layout;
            subLayoutMode = layout;
            saveState();
            applySubtitleUI();
            syncSubtitles(audio.currentTime, true);
        }
        if (e.detail > 0) { try { e.currentTarget.blur(); } catch {} }
    });
});

function updateSubtitleUI() {
    subtitleWidget?.classList.toggle('show', isSubtitleVisible);
    subtitleBtn?.classList.toggle('active', isSubtitleVisible);
    subtitleBtn?.setAttribute('aria-pressed', String(isSubtitleVisible));
}

subtitleBtn?.addEventListener('click', async () => {
    isSubtitleVisible = !isSubtitleVisible;
    updateSubtitleUI();
    syncClockSoloState();
    syncMvSize();
    saveState();
    if (isSubtitleVisible) await updateSubtitlesData();
    else refreshSubtitleScheduler();
});

/* ==========================================================================
   Smart Clock Scheduler & Solo Floating Clock Mode
   ========================================================================== */
function getFormattedDateParts(localDate) {
    const yyyy = localDate.getFullYear();
    const mm = String(localDate.getMonth() + 1).padStart(2, '0');
    const dd = String(localDate.getDate()).padStart(2, '0');
    const monthsShort = t('monthsShort', MONTHS_SHORT);
    const daysShort = t('daysShort', DAYS_SHORT);
    const daysFull = t('daysFull', DAYS_FULL);
    const mmm = monthsShort[localDate.getMonth()] || '';

    let baseDate = `${yyyy}. ${mm}. ${dd}`;
    switch (clockDateFormat) {
        case 'dmy_slash': baseDate = `${dd}/${mm}/${yyyy}`; break;
        case 'mdy_slash': baseDate = `${mm}/${dd}/${yyyy}`; break;
        case 'd_mmm_y':   baseDate = `${dd} ${mmm} ${yyyy}`; break;
        case 'ymd_dash':  baseDate = `${yyyy}-${mm}-${dd}`; break;
        case 'dmy_dot':   baseDate = `${dd}. ${mm}. ${yyyy}`; break;
        case 'ymd_dot':
        default:
            baseDate = `${yyyy}. ${mm}. ${dd}`;
            break;
    }

    const dayIdx = localDate.getDay();
    let weekday = '';
    if (clockWeekdayMode === 'short') weekday = daysShort[dayIdx] || DAYS_SHORT[dayIdx];
    else if (clockWeekdayMode === 'full') weekday = daysFull[dayIdx] || DAYS_FULL[dayIdx];

    clockWeekdayBtns.forEach((btn) => {
        if (btn.dataset.weekday === 'short') btn.textContent = daysShort[dayIdx] || DAYS_SHORT[dayIdx];
        else if (btn.dataset.weekday === 'full') btn.textContent = daysFull[dayIdx] || DAYS_FULL[dayIdx];
    });

    return { baseDate, weekday };
}

function updateJSTClock() {
    if (!timeDisplay || !dateDisplay) return;
    const now = new Date();
    const localDate = useJST
        ? new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }))
        : now;

    let hours = localDate.getHours();
    const mins = String(localDate.getMinutes()).padStart(2, '0');
    const secs = String(localDate.getSeconds()).padStart(2, '0');
    let suffix = '';

    if (!clockFormat24) {
        suffix = hours >= 12 ? ' PM' : ' AM';
        hours = hours % 12 || 12;
    }

    let timeHtml = `${String(hours).padStart(2, '0')}:${mins}`;
    if (clockShowSeconds) timeHtml += `:${secs}`;
    if (!clockFormat24) {
        timeHtml += `<span style="font-size:0.35em;margin-left:0.5vh;">${suffix}</span>`;
    }

    const { baseDate, weekday } = getFormattedDateParts(localDate);
    if (clockShowTime) {
        const inlineDate = weekday
            ? (clockDateFormat === 'ymd_dot' ? `${baseDate}. ${weekday}` : `${baseDate} · ${weekday}`)
            : baseDate;
        if (dateDisplay.textContent !== inlineDate || dateDisplay.children.length > 0) {
            dateDisplay.textContent = inlineDate;
        }
    } else {
        const dateHtml = weekday
            ? `<span class="date-main">${baseDate}</span><span class="date-day">${weekday}</span>`
            : `<span class="date-main">${baseDate}</span>`;
        if (dateDisplay.innerHTML !== dateHtml) {
            dateDisplay.innerHTML = dateHtml;
        }
    }

    if (timeDisplay.innerHTML !== timeHtml) timeDisplay.innerHTML = timeHtml;

    timeDisplay.style.display = clockShowTime ? 'block' : 'none';
    timeDisplay.style.fontSize = clockShowTime ? '6vh' : '';
    dateDisplay.style.fontSize = clockShowTime ? '2.5vh' : '4vh';
    timeDisplay.style.order = clockTimeTop ? 1 : 2;
    dateDisplay.style.order = clockTimeTop ? 2 : 1;

    const topEl = clockTimeTop ? timeDisplay : dateDisplay;
    const bottomEl = clockTimeTop ? dateDisplay : timeDisplay;
    topEl.style.marginBottom = clockShowTime ? '0.5vh' : '0';
    bottomEl.style.marginBottom = '0';
}

function isClockSoloMode() {
    if (isClockLocked) return false;
    const isSmallMvShowing = bgMode === 'song_mv_small' && Boolean(videoContainer && videoContainer.style.display === 'block');
    const isPlaylistShowing = Boolean(playlistWidget && playlistWidget.classList.contains('show'));
    const isSettingsShowing = Boolean(settingsWidget && settingsWidget.classList.contains('show'));
    return Boolean(isPlayerFolded && !isSubtitleVisible && !isSmallMvShowing && !isPlaylistShowing && !isSettingsShowing);
}

function getDockedClockRect() {
    if (!clockWidget) return null;
    const rect = clockWidget.getBoundingClientRect();
    let curTx = 0;
    let curTy = 0;
    const tr = window.getComputedStyle(clockWidget).transform;
    if (tr && tr !== 'none') {
        try {
            const m = new DOMMatrix(tr);
            curTx = m.m41 || 0;
            curTy = m.m42 || 0;
        } catch {}
    }
    return {
        left: rect.left - curTx,
        top: rect.top - curTy,
        width: rect.width,
        height: rect.height
    };
}

function clampClockSoloDelta(rawDx, rawDy, docked) {
    const pad = 8;
    const appRect = appWrapper ? appWrapper.getBoundingClientRect() : null;
    const minLeft = appRect ? Math.max(pad, appRect.left + pad) : pad;
    const maxRight = appRect ? Math.min(window.innerWidth - pad, appRect.right - pad) : (window.innerWidth - pad);
    const minTop = appRect ? Math.max(pad, appRect.top + pad) : pad;
    const maxBottom = appRect ? Math.min(window.innerHeight - pad, appRect.bottom - pad) : (window.innerHeight - pad);
    const minDx = minLeft - docked.left;
    const maxDx = Math.max(minDx, maxRight - docked.width - docked.left);
    const minDy = minTop - docked.top;
    const maxDy = Math.max(minDy, maxBottom - docked.height - docked.top);
    return {
        dx: Math.max(minDx, Math.min(maxDx, rawDx)),
        dy: Math.max(minDy, Math.min(maxDy, rawDy))
    };
}

function syncClockSoloState() {
    if (!clockWidget) return;
    const solo = isClockSoloMode();
    clockWidget.classList.toggle('clock-solo-draggable', solo);
    clockWidget.classList.toggle('clock-solo-transparent', solo);

    if (solo) {
        const rawDx = (clockSoloX / 100) * window.innerWidth;
        const rawDy = (clockSoloY / 100) * window.innerHeight;
        const docked = getDockedClockRect();
        const { dx, dy } = docked && docked.width > 0
            ? clampClockSoloDelta(rawDx, rawDy, docked)
            : { dx: rawDx, dy: rawDy };
        clockWidget.style.transform = `translate3d(${Math.round(dx)}px, ${Math.round(dy)}px, 0)`;
    } else {
        clockWidget.classList.remove('clock-dragging');
        clockWidget.style.transform = 'translate3d(0px, 0px, 0px)';
    }
    syncVisualizerVisibility();
}

window.syncClockSoloState = syncClockSoloState;
window.isClockSoloMode = isClockSoloMode;

// Drag handler for Solo Clock Mode (ignores corner icon buttons, preserves smooth return transition)
if (clockWidget) {
    let clockDrag = null;
    const endClockDrag = (commit, clientX = NaN, clientY = NaN) => {
        if (!clockDrag) return;
        const drag = clockDrag;
        clockDrag = null;
        clockWidget.classList.remove('clock-dragging');
        if (!commit || !drag.moved || !isClockSoloMode() || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
            syncClockSoloState();
            return;
        }
        const moveX = clientX - drag.startX;
        const moveY = clientY - drag.startY;
        const { dx, dy } = clampClockSoloDelta(drag.baseDx + moveX, drag.baseDy + moveY, drag.docked);
        clockSoloX = Number(((dx / Math.max(1, window.innerWidth)) * 100).toFixed(2));
        clockSoloY = Number(((dy / Math.max(1, window.innerHeight)) * 100).toFixed(2));
        syncClockSoloState();
        syncMvSize();
        saveState();
    };

    clockWidget.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || !isClockSoloMode()) return;
        if (e.target.closest('#player-fold-btn, #settings-btn, #subtitle-btn')) return;
        const docked = getDockedClockRect();
        if (!docked) return;
        const startRawDx = (clockSoloX / 100) * window.innerWidth;
        const startRawDy = (clockSoloY / 100) * window.innerHeight;
        const clamped = clampClockSoloDelta(startRawDx, startRawDy, docked);
        clockDrag = {
            startX: e.clientX,
            startY: e.clientY,
            baseDx: clamped.dx,
            baseDy: clamped.dy,
            docked,
            moved: false
        };
    });

    window.addEventListener('mousemove', (e) => {
        if (!clockDrag) return;
        if (!isClockSoloMode()) {
            endClockDrag(false);
            return;
        }
        const moveX = e.clientX - clockDrag.startX;
        const moveY = e.clientY - clockDrag.startY;
        if (!clockDrag.moved && Math.hypot(moveX, moveY) < 4) return;
        if (!clockDrag.moved) {
            clockDrag.moved = true;
            clockWidget.classList.add('clock-dragging');
        }
        const { dx, dy } = clampClockSoloDelta(clockDrag.baseDx + moveX, clockDrag.baseDy + moveY, clockDrag.docked);
        clockWidget.style.transform = `translate3d(${Math.round(dx)}px, ${Math.round(dy)}px, 0)`;
        if (!areAllUiPanelsClosed() && (isVisualizerInitialized || (visContainer && visContainer.style.display !== 'none'))) syncMvSize();
    });

    window.addEventListener('mouseup', (e) => endClockDrag(true, e.clientX, e.clientY));
    window.addEventListener('blur', () => endClockDrag(false));
    window.addEventListener('contextmenu', () => endClockDrag(false));
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) endClockDrag(false);
    });
}

function scheduleClockTick() {
    clearTimeout(clockTimer);
    clockTimer = null;
    if (isWallpaperPaused) return;
    updateJSTClock();

    const now = new Date();
    const delay = (clockShowTime && clockShowSeconds)
        ? (1000 - now.getMilliseconds() + 5)
        : ((60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 20);

    clockTimer = setTimeout(scheduleClockTick, Math.max(250, delay));
}

scheduleClockTick();

chkClock24h?.addEventListener('change', (e) => { clockFormat24 = e.target.checked; scheduleClockTick(); saveState(); });
chkClockSec?.addEventListener('change', (e) => { clockShowSeconds = e.target.checked; scheduleClockTick(); saveState(); });
chkClockTime?.addEventListener('change', (e) => { clockShowTime = e.target.checked; scheduleClockTick(); saveState(); });
chkClockJst?.addEventListener('change', (e) => { useJST = e.target.checked; scheduleClockTick(); saveState(); });
chkClockOrder?.addEventListener('change', (e) => { clockTimeTop = e.target.checked; updateJSTClock(); saveState(); });
chkClockLock?.addEventListener('change', (e) => {
    isClockLocked = e.target.checked;
    if (isClockLocked) {
        clockSoloX = 0;
        clockSoloY = 0;
    }
    syncClockSoloState();
    saveState();
});
function syncDateFormatButtonUI() {
    if (!clockDateCycleBtn) return;
    clockDateCycleBtn.textContent = CLOCK_DATE_LABELS[clockDateFormat] || 'DD/MM/YYYY';
}

clockDateCycleBtn?.addEventListener('click', () => {
    const idx = CLOCK_DATE_FORMATS.indexOf(clockDateFormat);
    const nextIdx = idx === -1 ? 0 : (idx + 1) % CLOCK_DATE_FORMATS.length;
    clockDateFormat = CLOCK_DATE_FORMATS[nextIdx];
    syncDateFormatButtonUI();
    updateJSTClock();
    saveState();
});

clockWeekdayBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
        const mode = btn.dataset.weekday;
        if (!CLOCK_WEEKDAY_MODES.includes(mode)) return;
        clockWeekdayMode = mode;
        clockWeekdayBtns.forEach((b) => b.classList.toggle('active', b === btn));
        updateJSTClock();
        saveState();
    });
});

clockWidget?.addEventListener('dblclick', (e) => {
    if (!isClockSoloMode() || e.target.closest('#player-fold-btn, #settings-btn, #subtitle-btn')) return;
    clockSoloX = 0;
    clockSoloY = 0;
    syncClockSoloState();
    saveState();
});

/* ==========================================================================
   Mouse Parallax Animation (Self-Terminating rAF)
   ========================================================================== */
window.addEventListener('mousemove', (e) => {
    if (!isBgMouseAnim || isWallpaperPaused) return;
    mouseX = (e.clientX / window.innerWidth) * 2 - 1;
    mouseY = (e.clientY / window.innerHeight) * 2 - 1;
    ensureParallaxLoop();
});

function ensureParallaxLoop() {
    if (!parallaxRafId && !isWallpaperPaused && (isBgMouseAnim || Math.abs(currentBgAnimX) > 0.005 || Math.abs(currentBgAnimY) > 0.005)) {
        parallaxRafId = requestAnimationFrame(updateBgParallax);
    }
}

function updateBgParallax() {
    if (isWallpaperPaused) {
        parallaxRafId = null;
        return;
    }

    if (isBgMouseAnim) {
        const sizeRatio = bgSizeValue / 100;
        const maxShiftX = Math.min((sizeRatio - 1) * 50, bgMouseSensitivity);
        const maxShiftY = Math.min((sizeRatio - 1) * 50, bgMouseSensitivity);
        targetBgAnimX = -mouseX * maxShiftX;
        targetBgAnimY = -mouseY * maxShiftY;
    } else {
        targetBgAnimX = 0;
        targetBgAnimY = 0;
    }

    const dx = targetBgAnimX - currentBgAnimX;
    const dy = targetBgAnimY - currentBgAnimY;
    if (Math.abs(dx) > 0.005 || Math.abs(dy) > 0.005) {
        currentBgAnimX += dx * 0.08;
        currentBgAnimY += dy * 0.08;
        applyBgTransform();
        parallaxRafId = requestAnimationFrame(updateBgParallax);
    } else {
        currentBgAnimX = targetBgAnimX;
        currentBgAnimY = targetBgAnimY;
        applyBgTransform();
        parallaxRafId = null;
    }
}

/* ==========================================================================
   Audio Visualizer (Lazy Init + Tiered FPS Cap)
   ========================================================================== */
function areAllUiPanelsClosed() {
    const isSettingsShowing = Boolean(settingsWidget && settingsWidget.classList.contains('show'));
    const isPlaylistShowing = Boolean(playlistWidget && playlistWidget.classList.contains('show'));
    return Boolean(isPlayerFolded && !isSubtitleVisible && !isSettingsShowing && !isPlaylistShowing);
}

let visHideClearTimer = null;
let isVisDecaying = false;

function syncVisualizerVisibility() {
    if (!visContainer) return;
    if (visHideClearTimer) {
        clearTimeout(visHideClearTimer);
        visHideClearTimer = null;
    }
    const enabled = Boolean(visCheckbox && visCheckbox.checked);
    const autoHidden = areAllUiPanelsClosed();
    visContainer.style.display = enabled ? 'flex' : 'none';
    visContainer.classList.toggle('vis-auto-hidden', autoHidden);
    if (!enabled) {
        stopVisualizerLoop();
        if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
    } else if (autoHidden) {
        stopVisualizerLoop();
        visHideClearTimer = setTimeout(() => {
            visHideClearTimer = null;
            if (areAllUiPanelsClosed() && ctx && canvas) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
        }, 260);
    } else {
        syncMvSize();
        if (isPlaying) {
            if (!isVisualizerInitialized) initVisualizer();
            startVisualizerLoop();
        }
    }
}

function getVisualizerFrameInterval() {
    if (performanceMode === 'efficient') return 1000 / 15;
    return 0;
}

function drawVisualizer(timestamp) {
    if ((!isPlaying && !isVisDecaying) || !visContainer || visContainer.style.display === 'none' || areAllUiPanelsClosed() || isWallpaperPaused) {
        visRafId = null;
        return;
    }

    visRafId = requestAnimationFrame(drawVisualizer);

    const minInterval = getVisualizerFrameInterval();
    if (minInterval > 0 && timestamp - visLastDrawTime < minInterval) {
        return;
    }
    const dt = visLastDrawTime > 0 ? Math.min(64, Math.max(8, timestamp - visLastDrawTime)) : 16.67;
    visLastDrawTime = timestamp;

    if (!analyser || !visDataArray || !ctx || !canvas) return;
    if (canvas.offsetWidth > 0 && canvas.width !== canvas.offsetWidth) {
        canvas.width = canvas.offsetWidth;
    }
    if (canvas.offsetHeight > 0 && canvas.height !== canvas.offsetHeight) {
        canvas.height = canvas.offsetHeight;
    }

    const halfBins = Math.floor(visBufferLen / 2);
    if (isPlaying) {
        isVisDecaying = false;
        analyser.getByteFrequencyData(visDataArray);
    } else {
        const decay = Math.pow(0.82, dt / 16.67);
        let anyActive = false;
        for (let i = 0; i < halfBins; i++) {
            const nextVal = Math.floor(visDataArray[i] * decay);
            visDataArray[i] = nextVal;
            if (nextVal > 1) anyActive = true;
        }
        if (!anyActive) {
            visDataArray.fill(0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            isVisDecaying = false;
            stopVisualizerLoop();
            return;
        }
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const sliceW = canvas.width / visBufferLen;
    const barW = sliceW * 0.7;
    const gapW = sliceW - barW;
    const centerX = canvas.width / 2;

    for (let i = 0; i < halfBins; i++) {
        const val = Math.min(1, (visDataArray[i] / 255) * audioSensitivity);
        if (!isPlaying && val <= 0) continue;
        const barH = isPlaying ? Math.max(barW, val * canvas.height * 0.8) : val * canvas.height * 0.8;
        const alpha = isPlaying ? Math.max(0.4, val) : Math.min(1, val * 1.4);
        ctx.fillStyle = `rgba(${visColor}, ${alpha})`;
        ctx.beginPath();
        const xRight = centerX + i * sliceW + gapW / 2;
        const xLeft = centerX - i * sliceW - barW - gapW / 2;
        const y = canvas.height - barH;
        if (ctx.roundRect) {
            ctx.roundRect(xRight, y, barW, barH, barW / 2);
            ctx.roundRect(xLeft, y, barW, barH, barW / 2);
        } else {
            ctx.rect(xRight, y, barW, barH);
            ctx.rect(xLeft, y, barW, barH);
        }
        ctx.fill();
    }
}

function startVisualizerLoop() {
    if (isVisualizerInitialized && isPlaying && !isWallpaperPaused && visContainer?.style.display !== 'none' && !areAllUiPanelsClosed()) {
        isVisDecaying = false;
        if (!visRafId) {
            visRafId = requestAnimationFrame(drawVisualizer);
        }
    }
}

function stopVisualizerLoop() {
    isVisDecaying = false;
    if (visRafId) {
        cancelAnimationFrame(visRafId);
        visRafId = null;
    }
}

function initVisualizer() {
    if (isVisualizerInitialized || !canvas || !ctx) return;
    try {
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextCtor) return;
        if (!audioCtx || audioCtx.state === 'closed') {
            audioCtx = new AudioContextCtor();
        }
        if (!analyser) {
            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
        }
        if (!audioSource) {
            if (audio._sourceNode) {
                audioSource = audio._sourceNode;
            } else {
                try {
                    audioSource = audioCtx.createMediaElementSource(audio);
                    audio._sourceNode = audioSource;
                } catch (sourceErr) {
                    console.warn('MediaElementSource already attached or failed:', sourceErr);
                }
            }
            if (audioSource) {
                try {
                    audioSource.connect(analyser);
                    analyser.connect(audioCtx.destination);
                } catch (connErr) {
                    console.warn('Audio node connection warning:', connErr);
                }
            }
        }

        visBufferLen = analyser.frequencyBinCount;
        visDataArray = new Uint8Array(visBufferLen);
        canvas.width = Math.max(1, canvas.offsetWidth || 300);
        canvas.height = Math.max(1, canvas.offsetHeight || 100);
        isVisualizerInitialized = true;
        if (isPlaying && audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
        startVisualizerLoop();
    } catch (err) {
        console.warn('Visualizer initialization skipped or not supported:', err);
        isVisualizerInitialized = false;
    }
}

visCheckbox?.addEventListener('change', (e) => {
    syncVisualizerVisibility();
    if (e.target.checked) syncMvSize();
    saveState();
});

/* ==========================================================================
   Smooth Scene Transition Overlay
   ========================================================================== */
const transitionOverlay = document.createElement('div');
transitionOverlay.id = 'transition-overlay';
Object.assign(transitionOverlay.style, {
    position: 'absolute',
    top: '0',
    left: '0',
    width: '100vw',
    height: '100vh',
    backgroundColor: '#000',
    zIndex: '9',
    opacity: '0',
    pointerEvents: 'none',
    transition: 'opacity 0.35s ease-in-out'
});
appWrapper?.appendChild(transitionOverlay);

let isTransitioning = false;
let currentTransitionType = null;
let transitionQueue = [];

async function runTransitionQueue(firstCallback) {
    try {
        await firstCallback();
    } catch (err) {
        console.error('Transition callback failed:', err);
    }
    while (transitionQueue.length > 0) {
        const nextTask = transitionQueue.shift();
        try {
            await nextTask.callback();
        } catch (err) {
            console.error('Queued transition callback failed:', err);
        }
    }
}

function doTransition(callback, type = 'song') {
    if (isTransitioning) {
        if (type === 'song') {
            const existingIdx = transitionQueue.findIndex((t) => t.type === 'song');
            if (existingIdx !== -1) {
                transitionQueue[existingIdx] = { callback, type };
                return;
            }
        }
        transitionQueue.push({ callback, type });
        return;
    }

    isTransitioning = true;
    currentTransitionType = type;

    if (performanceMode === 'efficient') {
        (async () => {
            try {
                await runTransitionQueue(callback);
            } finally {
                isTransitioning = false;
                currentTransitionType = null;
                if (transitionQueue.length > 0) {
                    const queued = transitionQueue.shift();
                    doTransition(queued.callback, queued.type);
                }
            }
        })();
        return;
    }

    transitionOverlay.style.opacity = '1';
    setTimeout(async () => {
        try {
            await runTransitionQueue(callback);
        } finally {
            transitionOverlay.style.opacity = '0';
            setTimeout(() => {
                isTransitioning = false;
                currentTransitionType = null;
                if (transitionQueue.length > 0) {
                    const queued = transitionQueue.shift();
                    doTransition(queued.callback, queued.type);
                }
            }, 350);
        }
    }, 350);
}

/* ==========================================================================
   Option B: In-App Preset Manager (presets.json + localStorage)
   ========================================================================== */
async function loadPresetsData() {
    builtinPresets = [];
    try {
        const res = await fetch('presets.json');
        if (res.ok) {
            const parsed = await res.json();
            if (Array.isArray(parsed)) {
                builtinPresets = parsed
                    .filter((p) => p && typeof p.name === 'string' && p.state && typeof p.state === 'object')
                    .map((p) => ({
                        name: p.name,
                        builtin: true,
                        state: sanitizePlainObject(p.state)
                    }));
            }
        }
    } catch {
        // Use fallback presets
    }
    if (builtinPresets.length === 0) {
        builtinPresets = FALLBACK_BUILTIN_PRESETS.map((p) => ({ ...p, state: { ...p.state } }));
    }

    userPresets = [];
    try {
        const rawUser = localStorage.getItem(STORAGE_PRESETS_KEY);
        if (rawUser) {
            const parsedUser = JSON.parse(rawUser);
            const rawPresetList = Array.isArray(parsedUser)
                ? parsedUser
                : (parsedUser && Array.isArray(parsedUser.presets) ? parsedUser.presets : null);
            if (rawPresetList) {
                let migratedPresets = false;
                userPresets = rawPresetList
                    .slice(0, MAX_PRESETS)
                    .filter((p) => p && typeof p.name === 'string' && p.state && typeof p.state === 'object' && !Array.isArray(p.state))
                    .map((p) => {
                        const cleanState = sanitizePlainObject(p.state);
                        if (migrateLayoutBaselineV2(cleanState)) {
                            migratedPresets = true;
                        }
                        return {
                            name: p.name.slice(0, 48),
                            builtin: false,
                            state: cleanState
                        };
                    });
                if (migratedPresets) saveUserPresets();
            }
        }
    } catch (err) {
        console.warn('Failed to parse user presets:', err);
    }
}

function saveUserPresets() {
    const sliced = userPresets.slice(0, MAX_PRESETS);
    const payload = { updatedAt: Date.now(), presets: sliced };
    try {
        localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(payload));
    } catch (err) {
        console.warn('Failed to persist presets:', err);
    }
    durableStoreSet('presets', payload);
}

function getAllPresets() {
    return [...builtinPresets, ...userPresets];
}

function getSelectedPreset() {
    if (!presetSelect) return null;
    const all = getAllPresets();
    const idx = parseInt(presetSelect.value, 10);
    return (!Number.isNaN(idx) && all[idx]) ? all[idx] : null;
}

function updatePresetActionButtons() {
    const selected = getSelectedPreset();
    const isUser = Boolean(selected && !selected.builtin);
    if (presetUpdateBtn) presetUpdateBtn.disabled = !isUser;
    if (presetDeleteBtn) presetDeleteBtn.disabled = !isUser;
    document.getElementById('preset-secondary-row')?.classList.toggle('is-hidden', !isUser);

    const customSelected = document.getElementById('preset-custom-selected');
    if (customSelected) {
        customSelected.textContent = selected ? getPresetDisplayName(selected) : t('selectPreset', 'Select Preset');
    }
}

function deleteUserPreset(preset) {
    if (!preset || preset.builtin) return;
    const prevSelected = getSelectedPreset();
    userPresets = userPresets.filter((p) => p.name !== preset.name);
    if (savedPresetName === preset.name) savedPresetName = null;
    saveUserPresets();
    const preferName = (prevSelected && prevSelected.name !== preset.name)
        ? prevSelected.name
        : (builtinPresets[0]?.name || null);
    populatePresetSelect(preferName);
    saveState();
}

function populatePresetSelect(preferName = null) {
    if (!presetSelect) return;
    const all = getAllPresets();
    preferName = preferName || (getSelectedPreset() || {}).name || savedPresetName;
    presetSelect.innerHTML = '';
    let selectedIdx = 0;

    all.forEach((preset, idx) => {
        const opt = document.createElement('option');
        opt.value = String(idx);
        opt.textContent = getPresetDisplayName(preset);
        presetSelect.appendChild(opt);
        if (preferName && preset.name === preferName) {
            selectedIdx = idx;
        }
    });

    presetSelect.value = String(selectedIdx);
    updatePresetActionButtons();

    const customOptions = document.getElementById('preset-custom-options');
    if (customOptions) {
        customOptions.innerHTML = '';
        all.forEach((preset, idx) => {
            const item = document.createElement('div');
            item.className = 'preset-custom-option' + (idx === selectedIdx ? ' active' : '');
            item.dataset.value = String(idx);
            item.setAttribute('role', 'option');
            item.setAttribute('aria-selected', String(idx === selectedIdx));

            const labelEl = document.createElement('span');
            labelEl.className = 'preset-option-label';
            const displayName = getPresetDisplayName(preset);
            labelEl.textContent = displayName;
            item.appendChild(labelEl);

            if (!preset.builtin) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'preset-option-delete';
                const delLabel = `${t('deletePrefix', 'Delete ')}${displayName}`;
                delBtn.title = delLabel;
                delBtn.setAttribute('aria-label', delLabel);
                delBtn.innerHTML = '<i class="fas fa-trash" aria-hidden="true"></i>';
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    deleteUserPreset(preset);
                });
                item.appendChild(delBtn);
            }

            item.addEventListener('click', (e) => {
                e.stopPropagation();
                presetSelect.value = String(idx);
                presetSelect.dispatchEvent(new Event('change'));
                customOptions.style.display = 'none';
                const customSel = document.getElementById('preset-custom-select');
                if (customSel) customSel.setAttribute('aria-expanded', 'false');
            });
            customOptions.appendChild(item);
        });
    }
}

presetSelect?.addEventListener('change', () => {
    updatePresetActionButtons();
    saveState();
    const customOptions = document.getElementById('preset-custom-options');
    if (customOptions && presetSelect) {
        const currentVal = presetSelect.value;
        customOptions.querySelectorAll('.preset-custom-option').forEach(el => {
            const isActive = el.dataset.value === currentVal;
            el.classList.toggle('active', isActive);
            el.setAttribute('aria-selected', String(isActive));
        });
    }
});

if (presetCustomSelect && presetCustomOptions) {
    presetCustomSelect.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = presetCustomOptions.style.display !== 'none';
        presetCustomOptions.style.display = isOpen ? 'none' : 'block';
        presetCustomSelect.setAttribute('aria-expanded', String(!isOpen));
    });
    presetCustomOptions.addEventListener('click', (e) => {
        e.stopPropagation();
    });
    presetCustomSelect.addEventListener('keydown', (e) => {
        if (e.target && e.target.closest?.('.preset-option-delete')) return;
        const isOpen = presetCustomOptions.style.display !== 'none';
        const all = getAllPresets();
        let currentIdx = parseInt(presetSelect?.value || '0', 10);
        if (Number.isNaN(currentIdx)) currentIdx = 0;

        if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            presetCustomOptions.style.display = isOpen ? 'none' : 'block';
            presetCustomSelect.setAttribute('aria-expanded', String(!isOpen));
        } else if (e.key === 'Escape' && !e.defaultPrevented) {
            if (isOpen) {
                e.preventDefault();
                e.stopPropagation();
                presetCustomOptions.style.display = 'none';
                presetCustomSelect.setAttribute('aria-expanded', 'false');
            }
        } else if (e.key === 'Tab') {
            if (isOpen) {
                presetCustomOptions.style.display = 'none';
                presetCustomSelect.setAttribute('aria-expanded', 'false');
            }
        } else if (e.key === 'Home') {
            if (isOpen && all.length > 0) {
                e.preventDefault();
                if (presetSelect) {
                    presetSelect.value = '0';
                    presetSelect.dispatchEvent(new Event('change'));
                }
                const activeEl = presetCustomOptions.children[0];
                if (activeEl && typeof activeEl.scrollIntoView === 'function') {
                    activeEl.scrollIntoView({ block: 'nearest' });
                }
            }
        } else if (e.key === 'End') {
            if (isOpen && all.length > 0) {
                e.preventDefault();
                const lastIdx = all.length - 1;
                if (presetSelect) {
                    presetSelect.value = String(lastIdx);
                    presetSelect.dispatchEvent(new Event('change'));
                }
                const activeEl = presetCustomOptions.children[lastIdx];
                if (activeEl && typeof activeEl.scrollIntoView === 'function') {
                    activeEl.scrollIntoView({ block: 'nearest' });
                }
            }
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!isOpen) {
                presetCustomOptions.style.display = 'block';
                presetCustomSelect.setAttribute('aria-expanded', 'true');
            } else if (currentIdx < all.length - 1) {
                const nextIdx = currentIdx + 1;
                if (presetSelect) {
                    presetSelect.value = String(nextIdx);
                    presetSelect.dispatchEvent(new Event('change'));
                }
                const activeEl = presetCustomOptions.children[nextIdx];
                if (activeEl && typeof activeEl.scrollIntoView === 'function') {
                    activeEl.scrollIntoView({ block: 'nearest' });
                }
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (!isOpen) {
                presetCustomOptions.style.display = 'block';
                presetCustomSelect.setAttribute('aria-expanded', 'true');
            } else if (currentIdx > 0) {
                const prevIdx = currentIdx - 1;
                if (presetSelect) {
                    presetSelect.value = String(prevIdx);
                    presetSelect.dispatchEvent(new Event('change'));
                }
                const activeEl = presetCustomOptions.children[prevIdx];
                if (activeEl && typeof activeEl.scrollIntoView === 'function') {
                    activeEl.scrollIntoView({ block: 'nearest' });
                }
            }
        }
    });
    document.addEventListener('click', (e) => {
        if (!(e.target instanceof Node) || !presetCustomSelect.contains(e.target)) {
            closePresetDropdown();
        }
    }, true);
}

async function applyPresetSeamless(stateObj) {
    const prevSongKey = playlist[currentIndex] ? getSongKey(playlist[currentIndex]) : null;
    const wasPlaying = isPlaying;

    failedMvSrc = '';
    applyStateObject(stateObj, { preserveUserPlaylists: true });
    updateFilters();
    applyBgTransform();
    scheduleClockTick();
    refreshSubtitleScheduler();
    applyKaraokeState();
    applyFuriganaState();
    refreshBgSlideshow(true);
    renderPlaylist();

    const newSong = playlist[currentIndex];
    const newSongKey = newSong ? getSongKey(newSong) : null;
    const sameSongLoaded = Boolean(
        prevSongKey &&
        newSongKey === prevSongKey &&
        audio &&
        audio.getAttribute('src')
    );

    if (!sameSongLoaded) {
        const loaded = await loadSong(currentIndex);
        if (!loaded) return;
        if (wasPlaying && !isWallpaperPaused) {
            playSong();
        } else if (isPlaying) {
            pauseSong();
        }
    } else {
        cancelVolumeFade();
    if (audio) {
        audio.volume = isMuted ? 0 : Math.max(0, Math.min(1, currentVolume * maxVolumeScale));
    }
        if (newSong) {
            applyMarquee(trackTitle, getDisplayTitle(newSong));
            applyMarquee(trackArtist, getDisplayArtist(newSong));
        }
        applyBackground();
        refreshBgSlideshow(true);
        renderBgGrid();
        await updateSubtitlesData();
        refreshSubtitleScheduler();
    }

    saveState();
}

presetLoadBtn?.addEventListener('click', () => {
    const selected = getSelectedPreset();
    if (!selected) return;
    doTransition(async () => {
        await applyPresetSeamless(selected.state);
    }, 'image');
});

function generateUniqueCustomPresetName() {
    const used = new Set(getAllPresets().map((p) => p.name.toLowerCase()));
    let n = 1;
    while (used.has(`custom ${n}`)) {
        n++;
    }
    return `Custom ${n}`;
}

if (presetNameInput) {
    presetNameInput.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        if (presetCustomOptions && presetCustomSelect) {
            presetCustomOptions.style.display = 'none';
            presetCustomSelect.setAttribute('aria-expanded', 'false');
        }
        presetNameInput.focus();
    });
    ['keydown', 'keypress', 'keyup'].forEach((evtName) => {
        presetNameInput.addEventListener(evtName, (e) => {
            e.stopPropagation();
        });
    });
}

presetNameInput?.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
        e.preventDefault();
        presetSaveBtn?.click();
    }
});

const HANGUL_L = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
const HANGUL_V = ['ㅏ','ㅐ','ㅑ','ㅒ','ㅓ','ㅔ','ㅕ','ㅖ','ㅗ','ㅘ','ㅙ','ㅚ','ㅛ','ㅜ','ㅝ','ㅞ','ㅟ','ㅠ','ㅡ','ㅢ','ㅣ'];
const HANGUL_T = ['','ㄱ','ㄲ','ㄳ','ㄴ','ㄵ','ㄶ','ㄷ','ㄹ','ㄺ','ㄻ','ㄼ','ㄽ','ㄾ','ㄿ','ㅀ','ㅁ','ㅂ','ㅄ','ㅅ','ㅆ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
const HANGUL_COMPOUND_V = { 'ㅗㅏ':'ㅘ', 'ㅗㅐ':'ㅙ', 'ㅗㅣ':'ㅚ', 'ㅜㅓ':'ㅝ', 'ㅜㅔ':'ㅞ', 'ㅜㅣ':'ㅟ', 'ㅡㅣ':'ㅢ' };
const HANGUL_COMPOUND_T = { 'ㄱㅅ':'ㄳ', 'ㄴㅈ':'ㄵ', 'ㄴㅎ':'ㄶ', 'ㄹㄱ':'ㄺ', 'ㄹㅁ':'ㄻ', 'ㄹㅂ':'ㄼ', 'ㄹㅅ':'ㄽ', 'ㄹㅌ':'ㄾ', 'ㄹㅍ':'ㄿ', 'ㄹㅎ':'ㅀ', 'ㅂㅅ':'ㅄ' };
const HANGUL_SPLIT_V = { 'ㅘ':['ㅗ','ㅏ'], 'ㅙ':['ㅗ','ㅐ'], 'ㅚ':['ㅗ','ㅣ'], 'ㅝ':['ㅜ','ㅓ'], 'ㅞ':['ㅜ','ㅔ'], 'ㅟ':['ㅜ','ㅣ'], 'ㅢ':['ㅡ','ㅣ'] };
const HANGUL_SPLIT_T = { 'ㄳ':['ㄱ','ㅅ'], 'ㄵ':['ㄴ','ㅈ'], 'ㄶ':['ㄴ','ㅎ'], 'ㄺ':['ㄹ','ㄱ'], 'ㄻ':['ㄹ','ㅁ'], 'ㄼ':['ㄹ','ㅂ'], 'ㄽ':['ㄹ','ㅅ'], 'ㄾ':['ㄹ','ㅌ'], 'ㄿ':['ㄹ','ㅍ'], 'ㅀ':['ㄹ','ㅎ'], 'ㅄ':['ㅂ','ㅅ'] };

function composeHangulChar(lIdx, vIdx, tIdx = 0) {
    return String.fromCharCode(0xAC00 + (lIdx * 21 * 28) + (vIdx * 28) + tIdx);
}

function decomposeHangulChar(ch) {
    const code = ch ? ch.charCodeAt(0) : -1;
    if (code < 0xAC00 || code > 0xD7A3) return null;
    const offset = code - 0xAC00;
    const lIdx = Math.floor(offset / (21 * 28));
    const vIdx = Math.floor((offset % (21 * 28)) / 28);
    const tIdx = offset % 28;
    return { lIdx, vIdx, tIdx };
}

function applyHangulJamo(text, jamo, maxLen) {
    const isC = HANGUL_L.includes(jamo);
    const isV = HANGUL_V.includes(jamo);
    if (!isC && !isV) return (text + jamo).slice(0, maxLen);

    const last = text.slice(-1);
    const prev = text.slice(0, -1);
    const decomp = decomposeHangulChar(last);

    if (isC) {
        if (decomp && decomp.tIdx === 0) {
            const tIdx = HANGUL_T.indexOf(jamo);
            if (tIdx > 0) return prev + composeHangulChar(decomp.lIdx, decomp.vIdx, tIdx);
        }
        if (decomp && decomp.tIdx > 0) {
            const pairT = HANGUL_COMPOUND_T[HANGUL_T[decomp.tIdx] + jamo];
            const compTIdx = pairT ? HANGUL_T.indexOf(pairT) : -1;
            if (compTIdx > 0) return prev + composeHangulChar(decomp.lIdx, decomp.vIdx, compTIdx);
        }
        return text.length < maxLen ? text + jamo : text;
    }

    if (decomp) {
        if (decomp.tIdx === 0) {
            const pairV = HANGUL_COMPOUND_V[HANGUL_V[decomp.vIdx] + jamo];
            const compVIdx = pairV ? HANGUL_V.indexOf(pairV) : -1;
            if (compVIdx >= 0) return prev + composeHangulChar(decomp.lIdx, compVIdx, 0);
            return text.length < maxLen ? text + jamo : text;
        }
        const codaChar = HANGUL_T[decomp.tIdx];
        const splitCoda = HANGUL_SPLIT_T[codaChar];
        let stayTIdx = 0;
        let moveLChar = codaChar;
        if (splitCoda) {
            stayTIdx = HANGUL_T.indexOf(splitCoda[0]);
            moveLChar = splitCoda[1];
        }
        const moveLIdx = HANGUL_L.indexOf(moveLChar);
        const newVIdx = HANGUL_V.indexOf(jamo);
        if (moveLIdx >= 0 && text.length < maxLen) {
            return prev + composeHangulChar(decomp.lIdx, decomp.vIdx, stayTIdx) + composeHangulChar(moveLIdx, newVIdx, 0);
        }
        return text;
    }

    const lastLIdx = HANGUL_L.indexOf(last);
    if (lastLIdx >= 0) {
        return prev + composeHangulChar(lastLIdx, HANGUL_V.indexOf(jamo), 0);
    }
    const pairStandaloneV = HANGUL_COMPOUND_V[last + jamo];
    if (pairStandaloneV) return prev + pairStandaloneV;
    return text.length < maxLen ? text + jamo : text;
}

function backspaceHangulText(text) {
    if (!text) return '';
    const last = text.slice(-1);
    const prev = text.slice(0, -1);
    const decomp = decomposeHangulChar(last);
    if (!decomp) {
        const sv = HANGUL_SPLIT_V[last];
        return sv ? prev + sv[0] : prev;
    }
    if (decomp.tIdx > 0) {
        const st = HANGUL_SPLIT_T[HANGUL_T[decomp.tIdx]];
        const nextTIdx = st ? HANGUL_T.indexOf(st[0]) : 0;
        return prev + composeHangulChar(decomp.lIdx, decomp.vIdx, nextTIdx);
    }
    const sv = HANGUL_SPLIT_V[HANGUL_V[decomp.vIdx]];
    if (sv) return prev + composeHangulChar(decomp.lIdx, HANGUL_V.indexOf(sv[0]), 0);
    return prev + HANGUL_L[decomp.lIdx];
}

const JA_DAKUTEN = {
    'か':'が','き':'ぎ','く':'ぐ','け':'げ','こ':'ご','さ':'ざ','し':'じ','す':'ず','せ':'ぜ','そ':'ぞ',
    'た':'だ','ち':'ぢ','つ':'づ','て':'で','と':'ど','は':'ば','ひ':'び','ふ':'ぶ','へ':'べ','ほ':'ぼ','う':'ゔ',
    'カ':'ガ','キ':'ギ','ク':'グ','ケ':'ゲ','コ':'ゴ','サ':'ザ','シ':'ジ','ス':'ズ','セ':'ゼ','ソ':'ゾ',
    'タ':'ダ','チ':'ヂ','ツ':'ヅ','テ':'デ','ト':'ド','ハ':'バ','ヒ':'ビ','フ':'ブ','ヘ':'ベ','ホ':'ボ','ウ':'ヴ',
    'ば':'ぱ','び':'ぴ','ぶ':'ぷ','べ':'ぺ','ぼ':'ぽ','バ':'パ','ビ':'ピ','ブ':'プ','ベ':'ペ','ボ':'ポ'
};
const JA_HANDAKUTEN = { 'は':'ぱ','ひ':'ぴ','ふ':'ぷ','へ':'ぺ','ほ':'ぽ','ハ':'パ','ヒ':'ピ','フ':'プ','ヘ':'ペ','ホ':'ポ','ば':'ぱ','び':'ぴ','ぶ':'ぷ','べ':'ぺ','ぼ':'ぽ','バ':'パ','ビ':'ピ','ブ':'プ','ベ':'ペ','ボ':'ポ' };
const JA_SMALL = {
    'あ':'ぁ','い':'ぃ','う':'ぅ','え':'ぇ','お':'ぉ','つ':'っ','や':'ゃ','ゆ':'ゅ','よ':'ょ','わ':'ゎ',
    'ア':'ァ','イ':'ィ','ウ':'ゥ','エ':'ェ','オ':'ォ','ツ':'ッ','ヤ':'ャ','ユ':'ュ','ヨ':'ョ','ワ':'ヮ','カ':'ヵ','ケ':'ヶ'
};
const JA_DAKUTEN_REV = Object.fromEntries(Object.entries(JA_DAKUTEN).filter(([k]) => !'ばびぶべぼバビブベボ'.includes(k)).map(([k, v]) => [v, k]));
const JA_HANDAKUTEN_REV = Object.fromEntries(Object.entries(JA_HANDAKUTEN).filter(([k]) => !'ばびぶべぼバビブベボ'.includes(k)).map(([k, v]) => [v, k]));
const JA_SMALL_REV = Object.fromEntries(Object.entries(JA_SMALL).map(([k, v]) => [v, k]));

const OSK_PINYIN_DICT = Object.freeze({
    a:['啊','阿'], ai:['爱','哀','艾','挨'], an:['安','暗','岸','按'], ang:['昂'], ao:['奥','傲'],
    ba:['八','吧','把','巴'], bai:['白','百','摆','败'], ban:['半','伴','班','版'], bang:['帮','棒','旁'], bao:['宝','抱','包','报'],
    bei:['北','悲','背','被'], ben:['本','奔'], bi:['比','笔','闭','碧'], bian:['边','变','遍'], biao:['表','标'], bie:['别'], bin:['宾','滨'], bing:['冰','兵','并'], bo:['波','播','博'], bu:['不','步','布','部'],
    ca:['擦'], cai:['才','采','彩','菜'], can:['残','参','灿'], cang:['藏','苍'], cao:['草'], ce:['测','策'], ceng:['曾','层'], cha:['茶','差','查'], chai:['拆'], chan:['蝉','缠'], chang:['唱','长','常','场'], chao:['超','朝','潮'], che:['车','彻'], chen:['晨','尘','沉','陈'], cheng:['城','成','星','程'], chi:['吃','迟','池'], chong:['虫','重','冲'], chou:['愁','秋'], chu:['出','初','处'], chuan:['船','川','传'], chuang:['窗','创'], chui:['吹','垂'], chun:['春','纯','唇'], chuo:['戳'], ci:['词','此','次','辞'], cong:['从','聪'], cu:['粗'], cuan:['窜'], cui:['翠','脆','催'], cun:['村','存'], cuo:['错'],
    da:['大','打','答','达'], dai:['带','待','代'], dan:['但','淡','单','丹'], dang:['当','党','荡'], dao:['道','到','倒','岛'], de:['的','得','地','德'], deng:['等','灯','登'], di:['地','低','底','笛'], dian:['电','点','典','店'], diao:['调','掉','雕'], die:['蝶','叠'], ding:['定','顶','听'], diu:['丢'], dong:['冬','东','动','懂'], dou:['都','豆','斗'], du:['读','独','度','渡'], duan:['短','段','断'], dui:['对','队'], dun:['顿','盾'], duo:['多','朵','躲'],
    e:['恶','鹅','额'], en:['恩'], er:['而','二','耳','儿'],
    fa:['发','法','罚'], fan:['繁','烦','反','饭'], fang:['方','放','房','芳'], fei:['飞','非','肥','菲'], fen:['分','纷','粉'], feng:['风','峰','枫','疯'], fo:['佛'], fou:['否'], fu:['浮','扶','服','福'],
    gai:['改','该','盖'], gan:['感','甘','干','敢'], gang:['刚','港','钢'], gao:['高','告'], ge:['歌','个','哥','格'], gei:['给'], gen:['跟','根'], geng:['更','耕'], gong:['共','工','公','宫'], gou:['够','构','勾'], gu:['古','故','孤','谷'], gua:['瓜','挂'], guai:['怪'], guan:['关','观','光','管'], guang:['光','广','逛'], gui:['归','鬼','贵','轨'], gun:['滚'], guo:['过','国','果'],
    ha:['哈'], hai:['海','还','孩','害'], han:['寒','含','喊','汉'], hang:['航','行'], hao:['好','号','豪'], he:['和','合','河','荷'], hei:['黑','嘿'], hen:['很','恨'], heng:['横','恒'], hong:['红','虹','宏','洪'], hou:['后','候'], hu:['湖','呼','狐','护'], hua:['花','画','话','华'], huai:['怀','坏'], huan:['欢','幻','换','还'], huang:['黄','荒','皇'], hui:['辉','回','会','灰'], hun:['魂','昏','婚'], huo:['火','或','活','获'],
    ji:['记','季','极','寂'], jia:['家','加','假','佳'], jian:['见','间','简','剑'], jiang:['江','将','讲','降'], jiao:['叫','角','交','教'], jie:['街','界','节','结'], jin:['金','今','近','进'], jing:['静','净','境','景'], jiong:['迥'], jiu:['久','九','酒','就'], ju:['居','句','剧','聚'], juan:['卷','倦'], jue:['觉','绝','决'], jun:['军','君','均'],
    ka:['卡','咖'], kai:['开','凯','楷'], kan:['看','刊'], kang:['康','抗'], kao:['靠','烤'], ke:['可','客','刻','科'], ken:['肯'], keng:['坑'], kong:['空','控','恐'], kou:['口','扣'], ku:['哭','酷','苦'], kua:['跨','夸'], kuai:['快','块'], kuan:['宽','款'], kuang:['狂','况','光'], kui:['亏','愧'], kun:['困','昆'], kuo:['阔','扩'],
    la:['拉','啦'], lai:['来','赖'], lan:['蓝','兰','懒','岚'], lang:['浪','朗','狼'], lao:['老','劳'], le:['乐','了'], lei:['泪','雷','累'], leng:['冷'], li:['里','离','力','丽'], lian:['恋','连','脸','怜'], liang:['亮','凉','两','量'], liao:['聊','了','辽'], lie:['烈','裂'], lin:['林','临','淋'], ling:['灵','零','铃','领'], liu:['流','留','六','柳'], long:['龙','笼','隆'], lou:['楼','漏'], lu:['路','露','录','鹿'], lv:['绿','律','滤','旅'], luan:['乱','暖'], lue:['略'], lun:['轮','论'], luo:['落','罗','洛','萝'],
    ma:['吗','妈','马','麻'], mai:['买','麦','卖','脉'], man:['漫','慢','满'], mang:['忙','茫','盲'], mao:['猫','毛','帽','貌'], me:['么'], mei:['美','梦','每','没'], men:['们','门','闷'], meng:['梦','萌','猛','蒙'], mi:['迷','密','米','蜜'], mian:['面','眠','绵'], miao:['妙','秒','描'], mie:['灭'], min:['民','敏'], ming:['明','名','鸣','命'], miu:['谬'], mo:['魔','莫','末','默'], mou:['某'], mu:['木','目','暮','慕'],
    na:['那','拿','哪','纳'], nai:['奶','耐','奈'], nan:['南','难','男'], nang:['囊'], nao:['闹','脑'], ne:['呢'], nei:['内'], nen:['嫩'], neng:['能'], ni:['你','泥','逆','拟'], nian:['念','年'], niang:['娘','酿'], niao:['鸟'], nie:['捏'], nin:['您'], ning:['宁','凝'], niu:['牛','扭'], nong:['浓','农'], nu:['怒','努'], nv:['女'], nuan:['暖'], nue:['虐'], nuo:['诺','落'],
    o:['哦','喔'], ou:['偶','欧','鸥'],
    pa:['怕','爬','帕'], pai:['拍','派','排'], pan:['盼','盘','攀'], pang:['旁','胖'], pao:['跑','泡','抛'], pei:['陪','配','佩'], pen:['喷'], peng:['风','朋','碰','梦'], pi:['皮','批','疲'], pian:['片','偏','篇'], piao:['飘','票','漂'], pie:['瞥'], pin:['拼','品','频'], ping:['平','静','苹','瓶'], po:['破','坡'], pou:['剖'], pu:['谱','朴','铺'],
    qi:['起','期','奇','七'], qia:['恰'], qian:['千','前','牵','浅'], qiang:['强','墙','抢'], qiao:['悄','桥','巧'], qie:['切','且'], qin:['琴','亲','青'], qing:['情','清','轻','晴'], qiong:['穷','穹'], qiu:['秋','求','球'], qu:['曲','去','趣','取'], quan:['全','泉','圈'], que:['却','缺','雀'], qun:['群'],
    ran:['然','染','燃'], rang:['让','嚷'], rao:['绕'], re:['热'], ren:['人','认','忍','任'], reng:['仍','扔'], ri:['日'], rong:['融','容','荣'], rou:['柔','肉'], ru:['如','入','乳'], ruan:['软'], rui:['锐','瑞'], run:['润'], ruo:['若','弱'],
    sa:['撒','萨'], sai:['赛','思'], san:['三','散','伞'], sang:['桑','丧'], sao:['扫','骚'], se:['色','涩'], sen:['森'], seng:['僧'], sha:['沙','傻'], shai:['晒'], shan:['山','闪','善','珊'], shang:['上','伤','赏','尚'], shao:['少','烧','梢'], she:['社','设','涉'], shen:['神','深','身','声'], sheng:['声','生','升','胜'], shi:['是','时','十','诗'], shou:['手','守','首','收'], shu:['书','树','舒','数'], shua:['刷'], shuai:['帅','衰'], shuan:['栓'], shuang:['双','爽'], shui:['水','睡','谁'], shun:['顺','瞬'], shuo:['说','烁'], si:['思','四','似','丝'], song:['送','松','颂'], sou:['搜'], su:['素','速','苏','诉'], suan:['酸','算'], sui:['随','碎','岁'], sun:['损','孙'], suo:['所','锁'],
    ta:['他','她','它','踏'], tai:['太','台','态'], tan:['叹','谈','弹','探'], tang:['糖','堂','躺'], tao:['逃','桃','淘'], te:['特'], teng:['疼','腾'], ti:['体','提','题','替'], tian:['天','甜','田'], tiao:['跳','条','调'], tie:['贴','铁'], ting:['听','停','庭','挺'], tong:['同','通','痛','童'], tou:['头','透','偷'], tu:['图','途','土','兔'], tuan:['团'], tui:['退','推'], tun:['吞'], tuo:['脱','托'],
    wa:['哇','瓦','挖'], wai:['外','歪'], wan:['晚','万','完','弯'], wang:['望','王','忘','往'], wei:['微','为','唯','未'], wen:['温','文','闻','问'], weng:['翁'], wo:['我','握','卧','窝'], wu:['无','舞','雾','物'],
    xi:['喜','西','夕','息'], xia:['夏','下','霞','狭'], xian:['仙','先','现','弦'], xiang:['想','响','香','向'], xiao:['宵','小','笑','晓'], xie:['写','谢','些','斜'], xin:['心','新','欣','信'], xing:['星','行','兴','醒'], xiong:['兄','胸'], xiu:['休','修','秀'], xu:['许','虚','序','须'], xuan:['选','旋','喧','宣'], xue:['雪','学','血'], xun:['寻','讯','巡'],
    ya:['呀','雅','亚','压'], yan:['烟','眼','言','颜'], yang:['阳','洋','扬','样'], yao:['要','遥','摇','耀'], ye:['夜','叶','也','野'], yi:['一','以','艺','忆'], yin:['音','因','银','吟'], ying:['影','英','应','樱'], yo:['哟'], yong:['永','拥','用','勇'], you:['有','友','又','游'], yu:['雨','语','羽','玉'], yuan:['远','愿','园','原'], yue:['乐','月','悦','约'], yun:['云','韵','晕','运'],
    za:['杂'], zai:['在','再','载'], zan:['暂','赞'], zang:['藏','脏'], zao:['早','造'], ze:['则','择'], zei:['贼'], zen:['怎'], zeng:['增','曾'], zha:['扎','炸'], zhai:['摘','窄'], zhan:['站','展','战'], zhang:['张','长','章'], zhao:['朝','找','照','招'], zhe:['这','着','哲'], zhen:['真','珍','阵','镇'], zheng:['正','整','争','筝'], zhi:['之','知','只','织'], zhong:['中','终','重','钟'], zhou:['周','舟','昼'], zhu:['主','竹','祝','逐'], zhua:['抓'], zhuai:['拽'], zhuan:['转','专'], zhuang:['装','妆','壮'], zhui:['追','坠'], zhun:['准'], zhuo:['桌','捉'], zi:['字','自','紫','子'], zong:['总','纵','踪'], zou:['走','奏'], zu:['足','组','祖'], zuan:['钻'], zui:['最','醉','嘴'], zun:['尊'], zuo:['作','做','坐','左']
});

function lookupPinyinCandidates(buf) {
    if (!buf) return [];
    const exact = Object.prototype.hasOwnProperty.call(OSK_PINYIN_DICT, buf) ? OSK_PINYIN_DICT[buf] : [];
    if (exact.length > 0) return exact;
    const partial = [];
    for (const [py, chars] of Object.entries(OSK_PINYIN_DICT)) {
        if (py.startsWith(buf)) {
            for (const c of chars) {
                if (!partial.includes(c)) partial.push(c);
                if (partial.length >= 8) return partial;
            }
        }
    }
    return partial;
}

/**
 * Binds a shared clickable on-screen keypad (localized by UI Language:
 * QWERTY for EN/ID, 2-Beolsik Hangul for KO, 50-on Kana for JA, Pinyin+Hanzi for ZH).
 */
function bindOnScreenKeyboard({ oskEl, kbdBtn, inputEl, maxLen = 48, onSubmit, onBeforeToggle }) {
    if (!oskEl || !kbdBtn || !inputEl) return;
    let oskShift = true;
    let manualMode = null;
    let pinyinBuf = '';

    const defaultModeForLang = () => {
        if (uiLanguage === 'ko') return 'ko';
        if (uiLanguage === 'ja') return 'ja_hira';
        if (uiLanguage === 'zh') return 'zh_pinyin';
        return 'latin';
    };

    const activeMode = () => manualMode || defaultModeForLang();

    const insertCommittedText = (str) => {
        if (!str) return;
        const room = maxLen - inputEl.value.length;
        if (room > 0) {
            inputEl.value += str.slice(0, room);
            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
    };

    const makeKeyBtn = (label, keyCode, cls = '') => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `preset-osk-key${cls ? ' ' + cls : ''}`;
        btn.textContent = label;
        btn.dataset.oskKey = keyCode;
        return btn;
    };

    const appendActionRow = (mode) => {
        const rowEl = document.createElement('div');
        rowEl.className = 'preset-osk-row';

        if (uiLanguage === 'ko') {
            const mBtn = makeKeyBtn(mode === 'ko' ? 'EN' : '한글', 'MODE_KO', 'wide');
            mBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                manualMode = mode === 'ko' ? 'latin' : 'ko';
                oskShift = manualMode !== 'ko';
                renderOsk();
                inputEl.focus();
            });
            rowEl.appendChild(mBtn);
        } else if (uiLanguage === 'ja') {
            const nextLabel = mode === 'ja_hira' ? 'カナ' : (mode === 'ja_kata' ? 'EN' : 'かな');
            const mBtn = makeKeyBtn(nextLabel, 'MODE_JA', 'wide');
            mBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                manualMode = mode === 'ja_hira' ? 'ja_kata' : (mode === 'ja_kata' ? 'latin' : 'ja_hira');
                renderOsk();
                inputEl.focus();
            });
            rowEl.appendChild(mBtn);
        } else if (uiLanguage === 'zh') {
            const mBtn = makeKeyBtn(mode === 'zh_pinyin' ? 'EN' : '中', 'MODE_ZH', 'wide');
            mBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                manualMode = mode === 'zh_pinyin' ? 'latin' : 'zh_pinyin';
                pinyinBuf = '';
                renderOsk();
                inputEl.focus();
            });
            rowEl.appendChild(mBtn);
        }

        const clrBtn = makeKeyBtn(t('oskClear', 'Clear'), 'CLR', 'wide');
        clrBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            pinyinBuf = '';
            inputEl.value = '';
            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
            if (mode === 'zh_pinyin') renderOsk();
            inputEl.focus();
        });
        rowEl.appendChild(clrBtn);

        const spBtn = makeKeyBtn(t('oskSpace', 'Space'), 'SPACE', 'space');
        spBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (mode === 'zh_pinyin' && pinyinBuf) {
                const cands = lookupPinyinCandidates(pinyinBuf);
                insertCommittedText(cands[0] || pinyinBuf);
                pinyinBuf = '';
                renderOsk();
            } else {
                insertCommittedText(' ');
            }
            inputEl.focus();
        });
        rowEl.appendChild(spBtn);

        const saveBtn = makeKeyBtn(t('oskSave', 'Save'), 'SAVE', 'wide active');
        saveBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (mode === 'zh_pinyin' && pinyinBuf) {
                const cands = lookupPinyinCandidates(pinyinBuf);
                insertCommittedText(cands[0] || pinyinBuf);
                pinyinBuf = '';
            }
            if (onSubmit) onSubmit();
            oskEl.style.display = 'none';
            kbdBtn.classList.remove('active');
            kbdBtn.setAttribute('aria-expanded', 'false');
            inputEl.focus();
        });
        rowEl.appendChild(saveBtn);
        oskEl.appendChild(rowEl);
    };

    const renderOsk = () => {
        const mode = activeMode();
        oskEl.innerHTML = '';

        if (mode === 'zh_pinyin') {
            const candBar = document.createElement('div');
            candBar.className = 'preset-osk-candidates';
            const pyPreview = document.createElement('span');
            pyPreview.className = 'preset-osk-pinyin-preview';
            pyPreview.textContent = pinyinBuf || '拼音';
            candBar.appendChild(pyPreview);
            const cands = lookupPinyinCandidates(pinyinBuf);
            cands.slice(0, 7).forEach((hz) => {
                const cBtn = document.createElement('button');
                cBtn.type = 'button';
                cBtn.className = 'preset-osk-cand-btn';
                cBtn.textContent = hz;
                cBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    insertCommittedText(hz);
                    pinyinBuf = '';
                    renderOsk();
                    inputEl.focus();
                });
                candBar.appendChild(cBtn);
            });
            oskEl.appendChild(candBar);
        }

        let rows;
        if (mode === 'ko') {
            rows = [
                ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
                oskShift
                    ? ['ㅃ', 'ㅉ', 'ㄸ', 'ㄲ', 'ㅆ', 'ㅛ', 'ㅕ', 'ㅑ', 'ㅒ', 'ㅖ']
                    : ['ㅂ', 'ㅈ', 'ㄷ', 'ㄱ', 'ㅅ', 'ㅛ', 'ㅕ', 'ㅑ', 'ㅐ', 'ㅔ'],
                ['ㅁ', 'ㄴ', 'ㅇ', 'ㄹ', 'ㅎ', 'ㅗ', 'ㅓ', 'ㅏ', 'ㅣ', '-'],
                ['SHIFT', 'ㅋ', 'ㅌ', 'ㅊ', 'ㅍ', 'ㅠ', 'ㅜ', 'ㅡ', 'BACK']
            ];
        } else if (mode === 'ja_hira' || mode === 'ja_kata') {
            rows = mode === 'ja_hira'
                ? [
                    ['あ', 'か', 'さ', 'た', 'な', 'は', 'ま', 'や', 'ら', 'わ', 'ん'],
                    ['い', 'き', 'し', 'ち', 'に', 'ひ', 'み', '゛', 'り', 'を', 'ー'],
                    ['う', 'く', 'す', 'つ', 'ぬ', 'ふ', 'む', 'ゆ', 'る', '゜', '「'],
                    ['え', 'け', 'せ', 'て', 'ね', 'へ', 'め', '小', 'れ', '・', '」'],
                    ['お', 'こ', 'そ', 'と', 'の', 'ほ', 'も', 'よ', 'ろ', 'BACK']
                ]
                : [
                    ['ア', 'カ', 'サ', 'タ', 'ナ', 'ハ', 'マ', 'ヤ', 'ラ', 'ワ', 'ン'],
                    ['イ', 'キ', 'シ', 'チ', 'ニ', 'ヒ', 'ミ', '゛', 'リ', 'ヲ', 'ー'],
                    ['ウ', 'ク', 'ス', 'ツ', 'ヌ', 'フ', 'ム', 'ユ', 'ル', '゜', '「'],
                    ['エ', 'ケ', 'セ', 'テ', 'ネ', 'ヘ', 'メ', '小', 'レ', '・', '」'],
                    ['オ', 'コ', 'ソ', 'ト', 'ノ', 'ホ', 'モ', 'ヨ', 'ロ', 'BACK']
                ];
        } else {
            rows = [
                ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
                ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
                ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '-'],
                [mode === 'zh_pinyin' ? 'PINYIN' : 'SHIFT', 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'BACK']
            ];
        }

        const isKana = mode === 'ja_hira' || mode === 'ja_kata';
        rows.forEach((row) => {
            const rowEl = document.createElement('div');
            rowEl.className = 'preset-osk-row';
            row.forEach((key) => {
                let label = key;
                let cls = isKana ? 'kana' : '';
                if (key === 'SHIFT') {
                    label = oskShift ? '⇧' : '⇩';
                    cls = `wide${oskShift ? ' active' : ''}`;
                } else if (key === 'PINYIN') {
                    label = '拼';
                    cls = 'wide active';
                } else if (key === 'BACK') {
                    label = '⌫';
                    cls = isKana ? 'wide kana' : 'wide';
                } else if (mode === 'latin' && /^[a-z]$/.test(key)) {
                    label = oskShift ? key.toUpperCase() : key;
                }
                const btn = makeKeyBtn(label, key, cls);
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (key === 'PINYIN') {
                        inputEl.focus();
                        return;
                    }
                    if (key === 'SHIFT') {
                        oskShift = !oskShift;
                        renderOsk();
                    } else if (key === 'BACK') {
                        if (mode === 'zh_pinyin' && pinyinBuf.length > 0) {
                            pinyinBuf = pinyinBuf.slice(0, -1);
                            renderOsk();
                        } else if (mode === 'ko') {
                            inputEl.value = backspaceHangulText(inputEl.value);
                            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
                        } else {
                            inputEl.value = inputEl.value.slice(0, -1);
                            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                    } else if (mode === 'ko') {
                        inputEl.value = applyHangulJamo(inputEl.value, key, maxLen);
                        if (oskShift && ['ㅃ','ㅉ','ㄸ','ㄲ','ㅆ','ㅒ','ㅖ'].includes(key)) {
                            oskShift = false;
                            renderOsk();
                        }
                        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
                    } else if (isKana && (key === '゛' || key === '゜' || key === '小')) {
                        const last = inputEl.value.slice(-1);
                        const map = key === '゛' ? JA_DAKUTEN : (key === '゜' ? JA_HANDAKUTEN : JA_SMALL);
                        const rev = key === '゛' ? JA_DAKUTEN_REV : (key === '゜' ? JA_HANDAKUTEN_REV : JA_SMALL_REV);
                        const rep = map[last] || rev[last];
                        if (rep) {
                            inputEl.value = inputEl.value.slice(0, -1) + rep;
                            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                    } else if (mode === 'zh_pinyin' && /^[a-z]$/.test(key)) {
                        if (pinyinBuf.length < 8) {
                            pinyinBuf += key;
                            renderOsk();
                        }
                    } else if (mode === 'zh_pinyin' && /^[0-9-]$/.test(key)) {
                        if (pinyinBuf) {
                            const cands = lookupPinyinCandidates(pinyinBuf);
                            insertCommittedText(cands[0] || pinyinBuf);
                            pinyinBuf = '';
                            renderOsk();
                        }
                        insertCommittedText(key);
                    } else {
                        const ch = (mode === 'latin' && /^[a-z]$/.test(key) && oskShift) ? key.toUpperCase() : key;
                        if (inputEl.value.length < maxLen) {
                            inputEl.value += ch;
                            if (mode === 'latin' && oskShift && /^[a-z]$/.test(key)) {
                                oskShift = false;
                                renderOsk();
                            }
                            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                    }
                    inputEl.focus();
                });
                rowEl.appendChild(btn);
            });
            oskEl.appendChild(rowEl);
        });

        appendActionRow(mode);
    };

    oskRefreshers.push(() => {
        manualMode = null;
        pinyinBuf = '';
        oskShift = defaultModeForLang() !== 'ko';
        if (oskEl.style.display !== 'none') renderOsk();
    });

    oskEl.addEventListener('mousedown', (e) => {
        if (e.target && e.target.closest('button')) e.preventDefault();
    });

    kbdBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (onBeforeToggle) onBeforeToggle();
        const willShow = oskEl.style.display === 'none';
        if (willShow) {
            pinyinBuf = '';
            oskShift = activeMode() !== 'ko';
            renderOsk();
        } else {
            pinyinBuf = '';
        }
        oskEl.style.display = willShow ? 'flex' : 'none';
        kbdBtn.classList.toggle('active', willShow);
        kbdBtn.setAttribute('aria-expanded', String(willShow));
        inputEl.focus();
    });
}

bindOnScreenKeyboard({
    oskEl: presetOsk,
    kbdBtn: presetKbdBtn,
    inputEl: presetNameInput,
    maxLen: 48,
    onBeforeToggle: () => {
        if (presetCustomOptions && presetCustomSelect) {
            presetCustomOptions.style.display = 'none';
            presetCustomSelect.setAttribute('aria-expanded', 'false');
        }
    },
    onSubmit: () => presetSaveBtn?.click()
});

bindOnScreenKeyboard({
    oskEl: plOsk,
    kbdBtn: plKbdBtn,
    inputEl: plNameInput,
    maxLen: MAX_PLAYLIST_NAME_LEN,
    onSubmit: () => submitPlaylistNameForm()
});

bindOnScreenKeyboard({
    oskEl: plSearchOsk,
    kbdBtn: plSearchKbdBtn,
    inputEl: plSearchInput,
    maxLen: 48,
    onSubmit: () => closePlaylistSearchOsk()
});

function closeAddSongOsk(which = 'both') {
    const closeOne = (oskEl, btnEl) => {
        if (oskEl) oskEl.style.display = 'none';
        if (btnEl) {
            btnEl.classList.remove('active');
            btnEl.setAttribute('aria-expanded', 'false');
        }
    };
    if (which === 'title' || which === 'both') closeOne(addSongTitleOsk, addSongTitleKbdBtn);
    if (which === 'artist' || which === 'both') closeOne(addSongArtistOsk, addSongArtistKbdBtn);
}

bindOnScreenKeyboard({
    oskEl: addSongTitleOsk,
    kbdBtn: addSongTitleKbdBtn,
    inputEl: addSongTitleInput,
    maxLen: 80,
    onBeforeToggle: () => closeAddSongOsk('artist'),
    onSubmit: () => closeAddSongOsk('title')
});

bindOnScreenKeyboard({
    oskEl: addSongArtistOsk,
    kbdBtn: addSongArtistKbdBtn,
    inputEl: addSongArtistInput,
    maxLen: 80,
    onBeforeToggle: () => closeAddSongOsk('title'),
    onSubmit: () => closeAddSongOsk('artist')
});

function shouldShowOsk(searchOverride = null, protocolOverride = null) {
    try {
        const searchStr = typeof searchOverride === 'string' ? searchOverride : (window.location?.search || '');
        const params = new URLSearchParams(searchStr);
        const rawOsk = (params.get('osk') || '').trim().toLowerCase();
        if (rawOsk === '1' || rawOsk === 'true') return true;
        if (rawOsk === '0' || rawOsk === 'false') return false;
    } catch {}
    const proto = typeof protocolOverride === 'string' ? protocolOverride : (window.location?.protocol || '');
    return proto === 'file:';
}

function applyOskVisibility(searchOverride = null, protocolOverride = null) {
    const show = shouldShowOsk(searchOverride, protocolOverride);
    document.body?.classList.toggle('hide-osk', !show);
    return show;
}
applyOskVisibility();
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('load', () => applyOskVisibility());
    setTimeout(() => applyOskVisibility(), 800);
}

let lastLocalConfigStamp = null;
let hadAppliedNonDefaultLocalConfig = false;
let isSyncingLocalConfig = false;
let localConfigFailCount = 0;

let localConfigPollTimer = null;
async function syncLocalHttpConfig() {
    const proto = window.location?.protocol || '';
    if ((proto !== 'http:' && proto !== 'https:') || isSyncingLocalConfig || localConfigFailCount >= 5) return false;
    isSyncingLocalConfig = true;
    try {
        const res = await fetch('local_config.json', { cache: 'no-store' });
        if (!res.ok) {
            localConfigFailCount++;
            if (localConfigFailCount >= 5 && localConfigPollTimer) {
                clearInterval(localConfigPollTimer);
                localConfigPollTimer = null;
            }
            return false;
        }
        if (res.headers?.get('x-songplayer-disk-api') === '1') {
            localDiskApiAvailable = true;
        }
        localConfigFailCount = 0;
        const cfg = await res.json();
        if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false;
        const stamp = JSON.stringify(cfg);
        if (stamp === lastLocalConfigStamp) return false;
        lastLocalConfigStamp = stamp;
        if (cfg._isDefault !== true) {
            hadAppliedNonDefaultLocalConfig = true;
            window.wallpaperPropertyListener?.applyUserProperties?.(cfg);
        } else if (hadAppliedNonDefaultLocalConfig) {
            hadAppliedNonDefaultLocalConfig = false;
            window.wallpaperPropertyListener?.applyUserProperties?.(cfg);
            if (isAppInitialized) saveState();
        } else if (typeof cfg.ui_language === 'string') {
            const normCfgLang = cfg.ui_language.trim().toLowerCase();
            if (UI_LANGS.includes(normCfgLang) && normCfgLang !== uiLanguage) {
                applyUiLanguage(normCfgLang);
                if (isAppInitialized) saveState();
            }
        }
        if (typeof cfg.hotkeys_enabled === 'boolean') {
            isLocalHotkeysEnabled = cfg.hotkeys_enabled;
        }
        if (cfg.hotkeys && typeof cfg.hotkeys === 'object' && !Array.isArray(cfg.hotkeys)) {
            for (const act of HOTKEY_ACTIONS) {
                const norm = normalizeHotkeyValue(cfg.hotkeys[act.id]);
                if (norm) localHotkeyMap[act.id] = norm;
            }
        }
        if (cfg._isDefault === true || cfg._customOpacity === false) {
            weContainerOpacityOverride = null;
            applyContainerOpacityOverride(null);
        } else {
            const rawOp = getWeNumericValue(cfg.container_opacity);
            if (rawOp !== null) {
                weContainerOpacityOverride = Math.round(clampNum(rawOp, 0, 100, 45));
                applyContainerOpacityOverride(weContainerOpacityOverride);
            }
        }
        return true;
    } catch {
        localConfigFailCount++;
        if (localConfigFailCount >= 5 && localConfigPollTimer) {
            clearInterval(localConfigPollTimer);
            localConfigPollTimer = null;
        }
        return false;
    } finally {
        isSyncingLocalConfig = false;
    }
}
if (window.location?.protocol === 'http:' || window.location?.protocol === 'https:') {
    syncLocalHttpConfig();
    window.addEventListener('focus', () => { syncLocalHttpConfig(); });
    localConfigPollTimer = setInterval(() => {
        if (!isWallpaperPaused) syncLocalHttpConfig();
    }, 2500);
}

presetSaveBtn?.addEventListener('click', () => {
    const rawName = (presetNameInput?.value || '').trim();
    const cleanName = (rawName || generateUniqueCustomPresetName()).slice(0, 48);
    if (builtinPresets.some((p) => p.name.toLowerCase() === cleanName.toLowerCase())) {
        return;
    }
    const existingIdx = userPresets.findIndex((p) => p.name === cleanName);
    if (existingIdx === -1 && userPresets.length >= MAX_PRESETS) {
        return;
    }

    const entry = { name: cleanName, builtin: false, state: captureStateSnapshot({ includePlaylists: false }) };
    if (existingIdx >= 0) {
        userPresets[existingIdx] = entry;
    } else {
        userPresets.push(entry);
    }
    saveUserPresets();
    populatePresetSelect(cleanName);
    saveState();
    if (presetNameInput) presetNameInput.value = '';
});

presetUpdateBtn?.addEventListener('click', () => {
    const selected = getSelectedPreset();
    if (!selected || selected.builtin) return;
    const target = userPresets.find((p) => p.name === selected.name);
    if (!target) return;
    target.state = captureStateSnapshot({ includePlaylists: false });
    saveUserPresets();
    saveState();
});

presetDeleteBtn?.addEventListener('click', () => {
    deleteUserPreset(getSelectedPreset());
});

/* ==========================================================================
   Visibility & Wallpaper Engine Pause Handling
   ========================================================================== */
function setWallpaperPausedState(paused) {
    isWallpaperPaused = Boolean(paused);
    if (typeof document !== 'undefined' && document.body) {
        document.body.classList.toggle('wallpaper-paused', isWallpaperPaused);
    }
    refreshBgSlideshow(true);

    if (isWallpaperPaused) {
        clearTimeout(clockTimer);
        clockTimer = null;
        cancelVolumeFade();
        if (audio) {
            audio.volume = isMuted ? 0 : Math.max(0, Math.min(1, currentVolume * maxVolumeScale));
        }
        stopVisualizerLoop();
        refreshSubtitleScheduler();
        if (parallaxRafId) {
            cancelAnimationFrame(parallaxRafId);
            parallaxRafId = null;
        }
        if (localVideo && !localVideo.paused) localVideo.pause();
        if (audioCtx && audioCtx.state === 'running' && !isPlaying) {
            audioCtx.suspend().catch(() => {});
        }
    } else {
        scheduleClockTick();
        if (resumeOnWallpaperUnpause) {
            resumeOnWallpaperUnpause = false;
            if (!isPlaying) playSong();
        }
        if (isVideoMode()) {
            const curMv = getEffectiveMvUrl(playlist[currentIndex]);
            if (curMv && failedMvSrc === curMv) {
                failedMvSrc = '';
                applyBackground();
            }
        }
        if (isPlaying) {
            syncVideoTime(audio.currentTime);
            if (visCheckbox?.checked) startVisualizerLoop();
            refreshSubtitleScheduler();
        } else if (typeof applyKaraokeFrame === 'function') {
            applyKaraokeFrame(getLiveKaraokeTimeSec());
        }
        if (isBgMouseAnim) {
            ensureParallaxLoop();
        }
    }
}

function syncWallpaperPausedState() {
    setWallpaperPausedState(isWePaused || isDocHidden);
}

document.addEventListener('visibilitychange', () => {
    isDocHidden = Boolean(document.hidden);
    if (isAppInitialized) {
        syncWallpaperPausedState();
    } else {
        isWallpaperPaused = isWePaused || isDocHidden;
        if (document.body) {
            document.body.classList.toggle('wallpaper-paused', isWallpaperPaused);
        }
    }
});

/* ==========================================================================
   Wallpaper Engine Property Listener
   ========================================================================== */
function getWePropertyValue(prop) {
    if (prop === null || prop === undefined) return undefined;
    if (typeof prop === 'object') return prop.value;
    return prop;
}

function getWeNumericValue(prop) {
    const val = getWePropertyValue(prop);
    if (typeof val === 'number') {
        return Number.isFinite(val) ? val : null;
    }
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed === '') return null;
        const n = Number(trimmed);
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

function encodeWeUriChars(pathStr) {
    const withPct = pathStr.replace(/%(?![0-9a-fA-F]{2})/g, '%25');
    return withPct.replace(/#/g, '%23').replace(/\?/g, '%3F').replace(/'/g, '%27').replace(/"/g, '%22');
}

function normalizeWeFileUri(rawVal, allowedExts = null) {
    if (typeof rawVal !== 'string') return '';
    const trimmed = rawVal.trim();
    if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return '';

    let normVal = trimmed
        .replace(/\\/g, '/')
        .replace(/%5c/gi, '/')
        .replace(/%2f/gi, '/')
        .replace(/^(?:\s|\.\/)+/, '')
        .trim()
        .replace(/^file%3a\/\//i, 'file://')
        .replace(/^(file:\/\/\/)([a-z])%3a\//i, (_, pfx, d) => `${pfx}${d.toUpperCase()}:/`)
        .replace(/^([a-z])%3a\//i, (_, d) => `${d.toUpperCase()}:/`);
    let lower = normVal.toLowerCase();
    if (normVal.startsWith('//') || lower.startsWith('file:////')) {
        return '';
    }
    normVal = normVal
        .replace(/^file:\/\/localhost\/([a-z]:\/)/i, (_, d) => `file:///${d.toUpperCase()}`)
        .replace(/^file:\/{1,3}([a-z]:\/)/i, (_, d) => `file:///${d.toUpperCase()}`)
        .replace(/^\/([a-z]:\/)/i, (_, d) => `file:///${d.toUpperCase()}`)
        .replace(/^([a-z]:\/)/i, (d) => d.toUpperCase());
    lower = normVal.toLowerCase();
    if (/^[a-z][a-z0-9+.-]*:/i.test(normVal)) {
        const isWinDrive = /^[a-z]:\//i.test(normVal);
        if (!isWinDrive && !lower.startsWith('file:///')) {
            return '';
        }
    }

    const isFileUri = lower.startsWith('file:///');
    const cleanTarget = encodeWeUriChars(normVal.replace(/^\/+/, ''));
    const candidate = isFileUri
        ? cleanTarget
        : (/^[a-z]:\//i.test(cleanTarget) ? `file:///${cleanTarget}` : cleanTarget);

    const safeUrl = sanitizeAssetUrl(candidate, true);
    if (!safeUrl) return '';

    if (Array.isArray(allowedExts) && allowedExts.length > 0) {
        const cleanPath = safeUrl.split(/[?#]/)[0].replace(/%2e/gi, '.');
        const dotIdx = cleanPath.lastIndexOf('.');
        const ext = dotIdx !== -1 ? cleanPath.slice(dotIdx + 1).toLowerCase() : '';
        if (!allowedExts.includes(ext)) return '';
    }
    return safeUrl;
}

function handleUserProperties(properties) {
    if (!properties || typeof properties !== 'object') return;

    if (properties.custom_bg_dir && getWePropertyValue(properties.custom_bg_dir) === '' && typeof handleWeDirectoryFiles === 'function') {
        handleWeDirectoryFiles('clear', 'custom_bg_dir', [], { initialHydrate: !isAppInitialized });
    }
    if (properties.custom_mv_dir && getWePropertyValue(properties.custom_mv_dir) === '' && typeof handleWeDirectoryFiles === 'function') {
        handleWeDirectoryFiles('clear', 'custom_mv_dir', [], { initialHydrate: !isAppInitialized });
    }

    let filtersUpdated = false;
    const nBrightness = getWeNumericValue(properties.bg_brightness);
    if (nBrightness !== null) {
        bgBrightness = clampNum(nBrightness / 2, 0, 100, bgBrightness);
        filtersUpdated = true;
    }
    const nBlur = getWeNumericValue(properties.bg_blur);
    if (nBlur !== null) {
        bgBlur = clampNum(nBlur, 0, 50, bgBlur);
        filtersUpdated = true;
    }
    const nContrast = getWeNumericValue(properties.bg_contrast);
    if (nContrast !== null) {
        bgContrast = clampNum(nContrast / 2, 0, 100, bgContrast);
        filtersUpdated = true;
    }
    const nSat = getWeNumericValue(properties.bg_saturation);
    if (nSat !== null) {
        bgSaturation = clampNum(nSat / 2, 0, 100, bgSaturation);
        filtersUpdated = true;
    }
    if (filtersUpdated) {
        updateFilters();
        syncBgFilterDisplays();
    }
    const nRate = getWeNumericValue(properties.playback_rate);
    if (nRate !== null) {
        playbackRate = clampNum(nRate, 0.25, 2, 1);
        if (audio) {
            audio.defaultPlaybackRate = playbackRate;
            audio.playbackRate = playbackRate;
        }
        if (localVideo) localVideo.playbackRate = playbackRate;
        if (typeof refreshSubtitleScheduler === 'function') {
            refreshSubtitleScheduler();
        }
    }
    const rawVisColor = getWePropertyValue(properties.visualizer_color);
    if (typeof rawVisColor === 'string') {
        const parts = rawVisColor.trim().split(/\s+/);
        if (parts.length >= 3 && parts.slice(0, 3).every((c) => c.trim() !== '' && Number.isFinite(Number(c)))) {
            visColor = parts
                .slice(0, 3)
                .map((c) => clampNum(Math.round(Number(c) * 255), 0, 255, 255))
                .join(', ');
        }
    }
    const nAudioSens = getWeNumericValue(properties.audio_sensitivity);
    if (nAudioSens !== null) {
        audioSensitivity = clampNum(nAudioSens, 0.1, 3, 1);
    }
    const rawTextColor = getWePropertyValue(properties.text_color);
    if (typeof rawTextColor === 'string') {
        const parts = rawTextColor.trim().split(/\s+/);
        if (parts.length >= 3 && parts.slice(0, 3).every((c) => c.trim() !== '' && Number.isFinite(Number(c)))) {
            const rgb = parts
                .slice(0, 3)
                .map((c) => clampNum(Math.round(Number(c) * 255), 0, 255, 255));
            const hex = `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
            document.documentElement.style.setProperty('--text-color', hex);
            document.documentElement.style.setProperty('--text-color-rgb', rgb.join(', '));
        }
    }
    const rawSubColor = getWePropertyValue(properties.subtitle_color);
    if (typeof rawSubColor === 'string') {
        const parts = rawSubColor.trim().split(/\s+/);
        if (parts.length >= 3 && parts.slice(0, 3).every((c) => c.trim() !== '' && Number.isFinite(Number(c)))) {
            const rgb = parts
                .slice(0, 3)
                .map((c) => clampNum(Math.round(Number(c) * 255), 0, 255, 255));
            const hex = `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
            if (hex === '#ffffff') {
                document.documentElement.style.removeProperty('--sub-color');
                document.documentElement.style.removeProperty('--sub-color-rgb');
            } else {
                document.documentElement.style.setProperty('--sub-color', hex);
                document.documentElement.style.setProperty('--sub-color-rgb', rgb.join(', '));
            }
        }
    }
    const nMouseSens = getWeNumericValue(properties.bg_mouse_sensitivity);
    if (nMouseSens !== null) {
        bgMouseSensitivity = clampNum(nMouseSens, 0.1, 3, 1);
    }
    const nContainerOpacity = getWeNumericValue(properties.container_opacity);
    if (nContainerOpacity !== null) {
        const clampedOpacity = Math.round(clampNum(nContainerOpacity, 0, 100, 45));
        const isInitialBulkDefault = Object.keys(properties).length > 2 && clampedOpacity === 45 && weContainerOpacityOverride === null;
        if (!isInitialBulkDefault) {
            weContainerOpacityOverride = clampedOpacity;
            applyContainerOpacityOverride(clampedOpacity);
        }
    }
    const rawUiLang = getWePropertyValue(properties.ui_language);
    if (typeof rawUiLang === 'string') {
        applyUiLanguage(rawUiLang.trim().toLowerCase());
    }
}

function handleGeneralProperties(properties) {
    if (!properties || typeof properties !== 'object') return;
    const nVol = getWeNumericValue(properties.volume);
    if (nVol !== null) {
        cancelVolumeFade();
        currentVolume = clampNum(nVol / 100, 0, 1, currentVolume);
        isMuted = false;
        if (audio) {
            audio.volume = currentVolume * maxVolumeScale;
        }
        updateVolumeUI(currentVolume);
        if (isAppInitialized) {
            saveState();
        }
    }
}

/* ==========================================================================
   Credits Modal
   ========================================================================== */
let creditToastTimer = null;
function positionAndShowToast(anchorEl, durationMs = 1400) {
    if (!creditToast) return;
    const boxW = window.innerWidth || document.documentElement?.clientWidth || 1280;
    const boxH = window.innerHeight || document.documentElement?.clientHeight || 720;
    const tw = creditToast.offsetWidth || 260;
    const th = creditToast.offsetHeight || 36;
    const rect = anchorEl && typeof anchorEl.getBoundingClientRect === 'function' ? anchorEl.getBoundingClientRect() : null;
    if (rect && rect.width > 0 && rect.height > 0) {
        const left = Math.min(Math.max(12, boxW - tw - 12), Math.max(12, rect.left));
        const top = Math.min(Math.max(12, boxH - th - 12), Math.max(12, rect.top - th - 8));
        creditToast.style.left = `${Math.round(left)}px`;
        creditToast.style.top = `${Math.round(top)}px`;
    } else {
        creditToast.style.left = `${Math.max(12, Math.round((boxW - tw) / 2))}px`;
        creditToast.style.top = '24px';
    }
    creditToast.classList.add('show');
    if (creditToastTimer) clearTimeout(creditToastTimer);
    creditToastTimer = setTimeout(() => {
        creditToast.classList.remove('show');
        creditToastTimer = null;
    }, durationMs);
}

function showCreditCopiedToast(anchorEl) {
    if (!creditToast || !anchorEl) return;
    creditToast.textContent = t('copiedToast', 'Copied!');
    positionAndShowToast(anchorEl, 1400);
}

function showUploadToast(msg, anchorEl = null, durationMs = 3200) {
    if (!creditToast || !msg) return;
    creditToast.textContent = String(msg);
    positionAndShowToast(anchorEl, durationMs);
}

const creditContent = creditModal?.querySelector('.credit-content');
const creditScrollbar = document.getElementById('credit-scrollbar');
const creditScrollTrack = document.getElementById('credit-scroll-track');
const creditScrollThumb = document.getElementById('credit-scroll-thumb');
const creditScrollUpBtn = document.getElementById('credit-scroll-up');
const creditScrollDownBtn = document.getElementById('credit-scroll-down');

function updateCreditScrollbar() {
    if (!creditContent || !creditScrollbar || !creditScrollThumb) return;
    const maxScroll = Math.max(0, creditContent.scrollHeight - creditContent.clientHeight);
    if (maxScroll <= 1) {
        creditScrollbar.style.display = 'none';
        if (creditScrollUpBtn) creditScrollUpBtn.disabled = true;
        if (creditScrollDownBtn) creditScrollDownBtn.disabled = true;
        return;
    }
    creditScrollbar.style.display = 'flex';
    const thumbPct = Math.max(18, Math.min(100, (creditContent.clientHeight / creditContent.scrollHeight) * 100));
    const topPct = (creditContent.scrollTop / maxScroll) * (100 - thumbPct);
    creditScrollThumb.style.height = `${thumbPct}%`;
    creditScrollThumb.style.top = `${topPct}%`;
    if (creditScrollUpBtn) creditScrollUpBtn.disabled = creditContent.scrollTop <= 1;
    if (creditScrollDownBtn) creditScrollDownBtn.disabled = creditContent.scrollTop >= maxScroll - 1;
}

let isCreditScrollDragging = false;
let justFinishedCreditDrag = false;
function jumpCreditScrollFromPointer(clientY) {
    if (!creditContent || !creditScrollTrack || !creditScrollThumb) return;
    const maxScroll = Math.max(0, creditContent.scrollHeight - creditContent.clientHeight);
    if (maxScroll <= 0) return;
    const rect = creditScrollTrack.getBoundingClientRect();
    const thumbH = creditScrollThumb.getBoundingClientRect().height || rect.height * 0.3;
    const usable = Math.max(1, rect.height - thumbH);
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top - thumbH / 2) / usable));
    creditContent.scrollTop = Math.round(ratio * maxScroll);
    updateCreditScrollbar();
}
if (creditScrollTrack) {
    creditScrollTrack.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        isCreditScrollDragging = true;
        creditScrollTrack.classList.add('is-dragging');
        jumpCreditScrollFromPointer(e.clientY);
    });
    window.addEventListener('mousemove', (e) => {
        if (isCreditScrollDragging) jumpCreditScrollFromPointer(e.clientY);
    });
    const stopCreditScrollDrag = () => {
        if (!isCreditScrollDragging) return;
        isCreditScrollDragging = false;
        justFinishedCreditDrag = true;
        setTimeout(() => { justFinishedCreditDrag = false; }, 0);
        creditScrollTrack.classList.remove('is-dragging');
    };
    window.addEventListener('mouseup', stopCreditScrollDrag);
    window.addEventListener('blur', stopCreditScrollDrag);
    window.addEventListener('contextmenu', stopCreditScrollDrag);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopCreditScrollDrag();
    });
}
creditScrollUpBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!creditContent) return;
    const step = Math.max(64, Math.round(creditContent.clientHeight * 0.28));
    creditContent.scrollTop = Math.max(0, creditContent.scrollTop - step);
    updateCreditScrollbar();
});
creditScrollDownBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!creditContent) return;
    const maxScroll = Math.max(0, creditContent.scrollHeight - creditContent.clientHeight);
    const step = Math.max(64, Math.round(creditContent.clientHeight * 0.28));
    creditContent.scrollTop = Math.min(maxScroll, creditContent.scrollTop + step);
    updateCreditScrollbar();
});
creditModal?.addEventListener('wheel', (e) => {
    if (!creditContent) return;
    const maxScroll = Math.max(0, creditContent.scrollHeight - creditContent.clientHeight);
    if (maxScroll <= 0) return;
    e.preventDefault();
    const dir = Math.sign(e.deltaY);
    if (dir === 0) return;
    const step = Math.max(48, Math.round(creditContent.clientHeight * 0.2));
    creditContent.scrollTop = Math.max(0, Math.min(maxScroll, creditContent.scrollTop + dir * step));
    updateCreditScrollbar();
}, { passive: false });
creditContent?.addEventListener('scroll', updateCreditScrollbar);
window.addEventListener('resize', () => {
    if (creditModal?.classList.contains('show')) updateCreditScrollbar();
});

let _creditReturnFocusEl = null;
function closeCreditModal() {
    const wasOpen = Boolean(creditModal && creditModal.classList.contains('show'));
    creditModal?.classList.remove('show');
    if (wasOpen) {
        const ret = _creditReturnFocusEl;
        _creditReturnFocusEl = null;
        if (ret && ret.isConnected && typeof ret.focus === 'function') {
            try { ret.focus({ preventScroll: true }); } catch {}
        }
    }
}

creditBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeDeleteConfirm(false);
    closeRestoreModal();
    if (typeof closeAddSongModal === 'function') closeAddSongModal();
    _creditReturnFocusEl = (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) ? document.activeElement : null;
    creditModal?.classList.add('show');
    requestAnimationFrame(updateCreditScrollbar);
    if (closeCreditBtn && typeof closeCreditBtn.focus === 'function') {
        try { closeCreditBtn.focus({ preventScroll: true }); } catch {}
    }
});

closeCreditBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeCreditModal();
});

creditModal?.addEventListener('click', (e) => {
    e.stopPropagation();
});

document.addEventListener('click', (e) => {
    if (justFinishedCreditDrag) return;
    if (creditModal?.classList.contains('show') && !creditModal.contains(e.target) && !creditBtn?.contains(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        closeCreditModal();
    }
}, true);

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && creditModal?.classList.contains('show')) {
        e.preventDefault();
        closeCreditModal();
    }
});

document.querySelectorAll('#credit-modal .credit-icon[data-link]').forEach((icon) => {
    const activateCopy = async (e) => {
        e.stopPropagation();
        const url = icon.dataset.link;
        if (!url || !/^https:\/\//i.test(url)) return;
        let copied = false;
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            try {
                await navigator.clipboard.writeText(url);
                copied = true;
            } catch {}
        }
        if (!copied && typeof document.execCommand === 'function') {
            try {
                const ta = document.createElement('textarea');
                ta.value = url;
                ta.setAttribute('readonly', '');
                ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
                document.body.appendChild(ta);
                ta.select();
                copied = Boolean(document.execCommand('copy'));
                ta.remove();
            } catch {}
        }
        if (copied) showCreditCopiedToast(icon);
    };
    icon.addEventListener('click', activateCopy);
    icon.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            activateCopy(e);
        }
    });
});

/* ==========================================================================
   Wallpaper Engine Container Opacity Override, Directory Auto-Loader & In-App Uploader
   ========================================================================== */
function applyContainerOpacityOverride(opacityPct) {
    if (!document.body) return;
    if (opacityPct === null || opacityPct === undefined || !Number.isFinite(opacityPct)) {
        document.body.classList.remove('custom-glass-opacity', 'custom-glass-opacity-zero');
        document.documentElement.style.removeProperty('--glass-opacity');
        return;
    }
    const clamped = Math.round(clampNum(opacityPct, 0, 100, 45));
    document.documentElement.style.setProperty('--glass-opacity', (clamped / 100).toFixed(3));
    document.body.classList.toggle('custom-glass-opacity-zero', clamped === 0);
    document.body.classList.toggle('custom-glass-opacity', clamped > 0);
}

function getFileExtLower(nameOrUrl) {
    if (typeof nameOrUrl !== 'string') return '';
    const clean = nameOrUrl.split(/[?#]/)[0];
    const dot = clean.lastIndexOf('.');
    return dot !== -1 ? clean.slice(dot + 1).toLowerCase() : '';
}

function stripFileExt(filename) {
    const dot = filename.lastIndexOf('.');
    return dot !== -1 ? filename.slice(0, dot) : filename;
}

function splitUrlDirAndBase(url) {
    const clean = url.split(/[?#]/)[0];
    const slash = clean.lastIndexOf('/');
    const dir = slash !== -1 ? clean.slice(0, slash) : '';
    const rawFile = slash !== -1 ? clean.slice(slash + 1) : clean;
    let decodedFile = rawFile;
    try { decodedFile = decodeURIComponent(rawFile); } catch {}
    return { dir, filename: decodedFile };
}

const SRT_LANG_ALIAS_MAP = Object.freeze({
    ja: 'ja', jp: 'ja', jpn: 'ja', 'ja-jp': 'ja',
    romaji: 'romaji', ro: 'romaji', rom: 'romaji',
    en: 'en', eng: 'en', 'en-us': 'en', 'en-gb': 'en',
    ko: 'ko', kr: 'ko', kor: 'ko', 'ko-kr': 'ko',
    zh: 'zh', cn: 'zh', chn: 'zh', chs: 'zh', cht: 'zh', zho: 'zh',
    'zh-cn': 'zh', 'zh-tw': 'zh', 'zh-hk': 'zh', 'zh-hans': 'zh', 'zh-hant': 'zh',
    id: 'id', ind: 'id', ina: 'id', 'id-id': 'id'
});

const SRT_LANG_SUFFIX_RE = /^(.*?)(?:[_.\-\s]+(ja[-_]jp|en[-_]us|en[-_]gb|ko[-_]kr|zh[-_]cn|zh[-_]tw|zh[-_]hk|zh[-_]hans|zh[-_]hant|id[-_]id|ja|jpn|jp|romaji|rom|ro|eng|en|ko|kor|kr|zh|zho|chn|chs|cht|cn|ind|ina|id)|[_.\-\s]*[\[\(](ja[-_]jp|en[-_]us|en[-_]gb|ko[-_]kr|zh[-_]cn|zh[-_]tw|zh[-_]hk|zh[-_]hans|zh[-_]hant|id[-_]id|ja|jpn|jp|romaji|rom|ro|eng|en|ko|kor|kr|zh|zho|chn|chs|cht|cn|ind|ina|id)[\]\)])\s*$/i;
const SRT_LANG_ANYWHERE_RE = /(?:^|[_.\-\s\[\(])(ja[-_]jp|en[-_]us|en[-_]gb|ko[-_]kr|zh[-_]cn|zh[-_]tw|zh[-_]hk|zh[-_]hans|zh[-_]hant|id[-_]id|ja|jpn|jp|romaji|rom|ro|eng|en|ko|kor|kr|zh|zho|chn|chs|cht|cn|ind|ina|id)(?=$|[_.\-\s\]\)])/gi;

function findLastAnywhereSrtLang(stem) {
    SRT_LANG_ANYWHERE_RE.lastIndex = 0;
    let last = null;
    let m;
    while ((m = SRT_LANG_ANYWHERE_RE.exec(stem)) !== null) {
        last = m;
    }
    return last;
}

function parseWeSrtStemAndLang(stem) {
    const raw = String(stem || '');
    const m = raw.match(SRT_LANG_SUFFIX_RE);
    const rawTag = m && (m[2] || m[3]);
    if (m && m[1] && rawTag) {
        const mapped = SRT_LANG_ALIAS_MAP[rawTag.toLowerCase().replace(/_/g, '-')];
        if (mapped) return { baseStem: m[1].trim(), lang: mapped };
    }
    const anyM = findLastAnywhereSrtLang(raw);
    if (anyM && anyM[1]) {
        const mapped = SRT_LANG_ALIAS_MAP[anyM[1].toLowerCase().replace(/_/g, '-')];
        if (mapped) {
            let cutEnd = anyM.index + anyM[0].length;
            if (raw[cutEnd] === ']' || raw[cutEnd] === ')') cutEnd++;
            const cleaned = (raw.slice(0, anyM.index) + raw.slice(cutEnd))
                .replace(/^[_.\-\s]+|[_.\-\s]+$/g, '')
                .trim();
            return { baseStem: cleaned || raw, lang: mapped };
        }
    }
    return { baseStem: raw, lang: '' };
}

function rebuildWeDirBackgrounds(newlyAddedUrls = []) {
    const sorted = [...weDirBgPaths].sort((a, b) => a.localeCompare(b));
    weDirBgs = sorted.map((url) => {
        const { filename } = splitUrlDirAndBase(url);
        return {
            bg: url,
            thumb: url,
            name: stripFileExt(filename) || 'Custom BG',
            isWeDir: true
        };
    });
    const lastNew = newlyAddedUrls.length > 0 ? newlyAddedUrls[newlyAddedUrls.length - 1] : '';
    rebuildAvailableBackgrounds({ selectNewBgUrl: lastNew });
}

const SUB_EXTENSIONS = ['srt', 'lrc', 'ass'];
const SUB_EXT_PRIORITY = Object.freeze({ srt: 1, lrc: 2, ass: 3 });

async function rebuildWeDirMvSongs(newlyAddedKeys = [], { initialHydrate = false } = {}) {
    const sorted = [...weDirMvPaths].sort((a, b) => a.localeCompare(b));
    weDirMvSongs = sorted.map((url) => {
        const { filename } = splitUrlDirAndBase(url);
        return {
            customKey: `we-dir:${url}`,
            title: stripFileExt(filename) || 'Custom MV',
            artist: '',
            musicFile: url,
            rawMusicFile: `we-mv:${url}`,
            audioName: filename || 'Custom MV',
            coverImage: '',
            mv: url,
            mvAsAudio: true,
            subtitle: {},
            genericSubtitle: '',
            default: true,
            isCustomMedia: true,
            isWeDir: true
        };
    });
    await rebuildAllMasterSongs({ selectNewKeys: initialHydrate ? [] : newlyAddedKeys });
}

function extractWeDirPath(rawItem) {
    if (typeof rawItem === 'string') return rawItem;
    if (rawItem && typeof rawItem === 'object') {
        const cand = rawItem.file || rawItem.path || rawItem.fullpath || rawItem.url || rawItem.uri || rawItem.src || '';
        return typeof cand === 'string' ? cand : '';
    }
    return '';
}

function describeWeDirSample(rawItem) {
    if (rawItem === undefined) return 'none';
    if (rawItem === null) return 'null';
    if (typeof rawItem === 'object') {
        const keys = Object.keys(rawItem).slice(0, 4).join('+');
        const inner = extractWeDirPath(rawItem);
        return `obj(${keys}):${inner ? describeWeDirSample(inner) : 'empty'}`;
    }
    if (typeof rawItem !== 'string') return typeof rawItem;
    const t = rawItem.trim();
    if (!t) return 'str:empty';
    let prefix = 'rel';
    if (/^file:\/\/\/[a-z]:/i.test(t)) prefix = 'file:///drive';
    else if (/^file:\/\/localhost/i.test(t)) prefix = 'file://localhost';
    else if (/^file:\/\/[a-z]:/i.test(t)) prefix = 'file://drive';
    else if (/^file:\//i.test(t)) prefix = 'file:/';
    else if (/^[a-z]:[\\/]/i.test(t)) prefix = 'drive';
    else if (/^\/[a-z]:/i.test(t)) prefix = '/drive';
    else if (/^[a-z]%3a/i.test(t)) prefix = 'pct-drive';
    else if (t.startsWith('//') || t.startsWith('\\\\')) prefix = 'unc';
    const dot = t.lastIndexOf('.');
    const ext = dot !== -1 ? t.slice(dot, Math.min(t.length, dot + 6)).replace(/[^a-zA-Z0-9.%]/g, '') : '';
    return `str:${prefix}${ext}`;
}

let weDirQueue = Promise.resolve();
const weDirHydratedOnce = new Set();
function handleWeDirectoryFiles(action, propertyName, files, options = {}) {
    weDirQueue = weDirQueue
        .catch(() => {})
        .then(() => handleWeDirectoryFilesImpl(action, propertyName, files, options));
    return weDirQueue;
}

async function handleWeDirectoryFilesImpl(action, propertyName, files, { initialHydrate = false } = {}) {
    if (!Array.isArray(files)) return;
    if (action !== 'remove' && action !== 'clear' && files.length > 0 && propertyName && !weDirHydratedOnce.has(propertyName)) {
        weDirHydratedOnce.add(propertyName);
        if ((propertyName === 'custom_bg_dir' && weDirBgPaths.size === 0) || (propertyName === 'custom_mv_dir' && weDirMvPaths.size === 0)) {
            initialHydrate = true;
        }
    }
    if (action === 'clear' || (action !== 'remove' && files.length === 0)) {
        if (propertyName === 'custom_bg_dir') {
            if (weDirBgPaths.size > 0) {
                weDirBgPaths.clear();
                rebuildWeDirBackgrounds([]);
                if (!initialHydrate) saveState();
            }
        } else if (propertyName === 'custom_mv_dir') {
            if (weDirMvPaths.size > 0) {
                for (const url of weDirMvPaths) weMvAudioProbeCache.delete(url);
                weDirMvPaths.clear();
                await rebuildWeDirMvSongs([], { initialHydrate });
                if (!initialHydrate) saveState();
            }
        }
        window.__weDirDebug = { propertyName, rawCount: 0, accepted: 0, skipped: 0, action: 'clear' };
        return;
    }
    if (files.length === 0) return;
    const sampleShape = describeWeDirSample(files[0]);
    if (propertyName === 'custom_bg_dir') {
        const addedUrls = [];
        let removedAny = false;
        for (const rawPath of files) {
            const pathStr = extractWeDirPath(rawPath);
            const url = normalizeWeFileUri(pathStr, BG_EXTENSIONS);
            if (!url) continue;
            if (action === 'remove') {
                if (weDirBgPaths.delete(url)) removedAny = true;
            } else {
                const isNew = !weDirBgPaths.has(url);
                weDirBgPaths.add(url);
                if (!initialHydrate && isNew && !deletedBgUrls.has(url) && !permanentlyDeletedBgUrls.has(url)) addedUrls.push(url);
            }
        }
        rebuildWeDirBackgrounds(addedUrls);
        window.__weDirDebug = { propertyName, rawCount: files.length, accepted: weDirBgPaths.size, skipped: 0, sample: sampleShape };
        if (!initialHydrate) {
            if (addedUrls.length > 0 || removedAny) saveState();
            if (typeof showUploadToast === 'function') {
                if (addedUrls.length > 0) {
                    showUploadToast(`Loaded ${addedUrls.length} custom BG${addedUrls.length === 1 ? '' : 's'}`);
                } else if (action !== 'remove' && weDirBgPaths.size === 0) {
                    showUploadToast(`No supported images found (${files.length} raw, ${sampleShape})`);
                }
            }
        }
    } else if (propertyName === 'custom_mv_dir') {
        const normalizedUrls = [];
        for (const rawPath of files) {
            const pathStr = extractWeDirPath(rawPath);
            const url = normalizeWeFileUri(pathStr, WE_MV_EXTENSIONS);
            if (url) normalizedUrls.push(url);
        }
        if (normalizedUrls.length === 0) {
            window.__weDirDebug = { propertyName, rawCount: files.length, accepted: weDirMvPaths.size, skipped: 0, sample: sampleShape };
            if (!initialHydrate && action !== 'remove' && typeof showUploadToast === 'function') {
                showUploadToast(`No playable MV found (${files.length} raw, ${sampleShape})`);
            }
            return;
        }

        if (action === 'remove') {
            let changed = false;
            for (const url of normalizedUrls) {
                weMvAudioProbeCache.delete(url);
                if (weDirMvPaths.delete(url)) changed = true;
            }
            if (changed) {
                await rebuildWeDirMvSongs([], { initialHydrate });
                if (!initialHydrate) saveState();
            }
            window.__weDirDebug = { propertyName, rawCount: files.length, accepted: weDirMvPaths.size, skipped: 0 };
            return;
        }

        for (const u of normalizedUrls) weMvAudioProbeCache.delete(u);
        const uniqueNew = [...new Set(normalizedUrls)].filter((u) => !weDirMvPaths.has(u));
        if (uniqueNew.length === 0) return;

        const addedKeys = [];
        let skippedSilent = 0;
        const CONCURRENCY = 4;
        for (let i = 0; i < uniqueNew.length; i += CONCURRENCY) {
            const batch = uniqueNew.slice(i, i + CONCURRENCY);
            const results = await Promise.all(batch.map(async (url) => ({
                url,
                hasAudio: await probeMediaUrlHasAudioTrack(url)
            })));
            for (const { url, hasAudio } of results) {
                if (!hasAudio) {
                    skippedSilent++;
                    continue;
                }
                weDirMvPaths.add(url);
                const key = `we-dir:${url}`;
                if (!initialHydrate && !deletedSongKeys.has(key) && !permanentlyDeletedSongKeys.has(key)) {
                    addedKeys.push(key);
                }
            }
        }
        await rebuildWeDirMvSongs(addedKeys, { initialHydrate });
        window.__weDirDebug = { propertyName, rawCount: files.length, accepted: weDirMvPaths.size, skipped: skippedSilent };
        if (!initialHydrate) {
            if (addedKeys.length > 0) saveState();
            if (typeof showUploadToast === 'function') {
                if (addedKeys.length > 0 && skippedSilent > 0) {
                    showUploadToast(`Loaded ${addedKeys.length} custom MV${addedKeys.length === 1 ? '' : 's'} (${skippedSilent} silent skipped)`);
                } else if (addedKeys.length > 0) {
                    showUploadToast(`Loaded ${addedKeys.length} custom MV${addedKeys.length === 1 ? '' : 's'}`);
                } else if (skippedSilent > 0) {
                    showUploadToast(`Skipped ${skippedSilent} silent MV${skippedSilent === 1 ? '' : 's'} without audio track`);
                } else if (weDirMvPaths.size === 0) {
                    showUploadToast('No playable MV with audio found in selected folder');
                }
            }
        }
    }
}

const ALLOWED_RASTER_IMAGE_MIMES = new Set([
    'image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'
]);

function isAllowedRasterImageFile(file) {
    if (!file || !(file instanceof Blob)) return false;
    const ext = getFileExtLower(file.name || '');
    const mime = String(file.type || '').trim().toLowerCase();
    if (ext === 'svg' || mime.includes('svg')) return false;
    return BG_EXTENSIONS.includes(ext) || ALLOWED_RASTER_IMAGE_MIMES.has(mime);
}

function probeImageBlobValid(blob) {
    if (!blob || !(blob instanceof Blob) || blob.size === 0) return Promise.resolve(false);
    if (String(blob.type || '').toLowerCase().includes('svg') || getFileExtLower(blob.name || '') === 'svg') {
        return Promise.resolve(false);
    }
    if (typeof URL?.createObjectURL !== 'function' || typeof Image !== 'function') return Promise.resolve(true);
    const url = URL.createObjectURL(blob);
    return new Promise((resolve) => {
        const img = new Image();
        let settled = false;
        const done = (ok) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            img.onload = null;
            img.onerror = null;
            try { img.src = ''; } catch {}
            try { URL.revokeObjectURL(url); } catch {}
            resolve(ok);
        };
        const timer = setTimeout(() => done(false), 5000);
        img.onload = () => done(img.naturalWidth > 0 && img.naturalHeight > 0);
        img.onerror = () => done(false);
        img.src = encodeRelativeAssetUrl(url);
    });
}

function probeVideoBlobValid(blob) {
    if (!blob || !(blob instanceof Blob) || blob.size === 0) return Promise.resolve(false);
    if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') return Promise.resolve(true);
    const url = URL.createObjectURL(blob);
    return new Promise((resolve) => {
        const v = document.createElement('video');
        v.muted = true;
        v.preload = 'metadata';
        v.playsInline = true;
        let settled = false;
        const done = (ok) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            v.onloadedmetadata = null;
            v.onerror = null;
            try { v.removeAttribute('src'); v.load(); } catch {}
            try { URL.revokeObjectURL(url); } catch {}
            resolve(ok);
        };
        const timer = setTimeout(() => done(false), 6000);
        v.onloadedmetadata = () => done(v.videoWidth > 0 && v.videoHeight > 0);
        v.onerror = () => done(false);
        v.src = url;
    });
}

let bgUploadChain = Promise.resolve(0);

function addIdbCustomBgFiles(fileList, opts = {}) {
    const snapshot = Array.from(fileList || []);
    bgUploadChain = bgUploadChain.catch(() => 0).then(() => addIdbCustomBgFilesImpl(snapshot, opts));
    return bgUploadChain;
}

async function addIdbCustomBgFilesImpl(fileList, { selectNewBg = true } = {}) {
    if (!fileList || fileList.length === 0 || typeof URL?.createObjectURL !== 'function') return 0;
    let addedCount = 0;
    let lastAddedUrl = '';
    let firstErr = '';
    for (const file of Array.from(fileList)) {
        if ((diskCustomBgs.length + idbCustomBgs.length) >= MAX_CUSTOM_BGS) {
            if (!firstErr) firstErr = t('errMaxBgsReached', 'Maximum custom background limit ($1) reached.').replace('$1', () => String(MAX_CUSTOM_BGS));
            break;
        }
        if (!file || !(file instanceof Blob)) continue;
        const fileName = file.name || 'image';
        if (file.size === 0) {
            if (!firstErr) firstErr = t('errEmptyFile', '"$1" is empty (0 bytes).').replace('$1', () => fileName);
            continue;
        }
        if (!isAllowedRasterImageFile(file)) {
            if (!firstErr) firstErr = t('errUnsupportedImage', '"$1" is not a supported image format.').replace('$1', () => fileName);
            continue;
        }
        if (file.size > MAX_IMAGE_BYTES) {
            const maxMb = String(Math.round(MAX_IMAGE_BYTES / (1024 * 1024)));
            if (!firstErr) firstErr = t('errImageTooLarge', '"$1" exceeds max image size ($2 MB).').replace('$1', () => fileName).replace('$2', () => maxMb);
            continue;
        }
        if (!(await probeImageBlobValid(file))) {
            if (!firstErr) firstErr = t('errUnsupportedImage', '"$1" is not a supported image format.').replace('$1', () => fileName);
            continue;
        }

        const name = stripFileExt(file.name || '') || 'Custom BG';
        if (localDiskApiAvailable) {
            let uploadedPath = '';
            let uploadedWasDeduplicated = false;
            try {
                const uploadName = ensureFileNameExt(fileName, file.type, 'bg');
                const uploadMeta = await uploadFileToDiskServerMeta('bg', file, uploadName);
                uploadedPath = uploadMeta.path;
                uploadedWasDeduplicated = uploadMeta.deduplicated;
                const finalDiskName = stripFileExt(splitUrlDirAndBase(uploadedPath).filename) || name;
                const regRes = await fetch('/api/custom/bg', {
                    method: 'POST',
                    headers: apiFetchHeaders({ 'Content-Type': 'application/json' }),
                    body: JSON.stringify({ name: finalDiskName, path: uploadedPath })
                });
                if (!regRes.ok) {
                    const reason = await readApiErrorReason(regRes);
                    throw new Error(`register bg: HTTP ${regRes.status}${reason ? ` (${reason})` : ''}`);
                }
                const regData = await regRes.json();
                if (!regData || !regData.ok || !regData.entry) throw new Error('Invalid manifest entry');
                const entry = regData.entry;
                const existingDiskBg = diskCustomBgs.find((b) => b.diskId === entry.id);
                if (!regData.deduplicated && !existingDiskBg) {
                    diskCustomBgs.push({
                        bg: entry.bg,
                        thumb: entry.thumb || entry.bg,
                        name: entry.name || finalDiskName,
                        isDiskCustom: true,
                        diskId: entry.id,
                        fileSha256: typeof entry.fileSha256 === 'string' ? entry.fileSha256 : (uploadMeta.sha256 || ''),
                        fileSize: Number(entry.fileSize) || uploadMeta.size || 0
                    });
                    lastAddedUrl = entry.bg;
                    addedCount++;
                } else if (existingDiskBg) {
                    if (!existingDiskBg.fileSha256 && uploadMeta.sha256) existingDiskBg.fileSha256 = uploadMeta.sha256;
                    if (!existingDiskBg.fileSize && uploadMeta.size) existingDiskBg.fileSize = uploadMeta.size;
                    const binKey = getBgBinKey(existingDiskBg);
                    if (binKey && deletedBgUrls.has(binKey) && !permanentlyDeletedBgUrls.has(binKey)) {
                        deletedBgUrls.delete(binKey);
                        lastAddedUrl = existingDiskBg.bg;
                        addedCount++;
                    }
                }
            } catch (err) {
                if (uploadedPath && !uploadedWasDeduplicated) await cleanupDiskServerPaths([uploadedPath]);
                if (err && err.statusCode === 400) {
                    if (!firstErr) firstErr = t('errUnsupportedImage', '"$1" is not a supported image format.').replace('$1', () => fileName);
                    continue;
                }
                console.error('[SongPlayer] Disk BG save failed:', err);
                if (!firstErr) {
                    firstErr = formatDiskSaveError(err, 'bg');
                }
                break;
            }
            continue;
        }

        if (isHttpOrigin()) {
            if (!firstErr) firstErr = t('errSaveSongFailed', 'Failed to save song (check file format, size limit, or max custom song count).');
            break;
        }

        const fileSha256 = await computeBlobSha256(file);
        const fileSize = file.size;
        const existingIdbBg = fileSha256 ? idbCustomBgs.find((b) => b.fileSha256 === fileSha256 && Number(b.fileSize) === fileSize) : null;
        if (existingIdbBg) {
            const binKey = getBgBinKey(existingIdbBg);
            if (binKey && deletedBgUrls.has(binKey) && !permanentlyDeletedBgUrls.has(binKey)) {
                deletedBgUrls.delete(binKey);
                lastAddedUrl = existingIdbBg.bg;
                addedCount++;
            }
            continue;
        }
        const usedBgNames = new Set([...builtinBackgrounds, ...diskCustomBgs, ...idbCustomBgs].map((b) => String(b?.name || '').trim().toLowerCase()));
        let uniqueBgName = name;
        if (usedBgNames.has(uniqueBgName.toLowerCase())) {
            for (let n = 2; n <= 999; n++) {
                const cand = `${name}_${n}`;
                if (!usedBgNames.has(cand.toLowerCase())) { uniqueBgName = cand; break; }
            }
        }

        const id = `bg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const saved = await idbPut('custom_bgs', { id, name: uniqueBgName, mime: file.type || '', fileSha256, fileSize, blob: file, createdAt: Date.now() });
        if (!saved) {
            if (!firstErr) {
                firstErr = lastIdbErrorName === 'QuotaExceededError'
                    ? t('errStorageQuota', 'Storage full: could not save "$1". Free space or remove unused custom files.').replace('$1', () => fileName)
                    : t('errSaveSongFailed', 'Failed to save song (check file format, size limit, or max custom song count).');
            }
            break;
        }
        const url = URL.createObjectURL(file);
        idbBgObjectUrls.set(id, url);
        idbCustomBgs.push({ bg: url, thumb: url, name: uniqueBgName, isIdbCustom: true, idbId: id, fileSha256, fileSize });
        lastAddedUrl = url;
        addedCount++;
    }
    if (addedCount > 0) {
        rebuildAvailableBackgrounds({ selectNewBgUrl: selectNewBg ? lastAddedUrl : '' });
        updateRestoreButtonsUI();
        saveState();
    }
    if (firstErr) {
        showUploadToast(firstErr, bgAddBtn || bgGridWrapper);
    }
    return addedCount;
}

async function validateAndReadSrtFile(file) {
    if (!file || !(file instanceof Blob)) return { ok: false, error: t('errInvalidFile', 'Invalid file.') };
    const fileName = file.name || 'file';
    if (!SUB_EXTENSIONS.includes(getFileExtLower(fileName))) {
        return { ok: false, error: t('errNotSrtFile', '"$1" is not a .srt, .lrc, or .ass subtitle file.').replace('$1', () => fileName) };
    }
    if (file.size === 0) {
        return { ok: false, error: t('errEmptyFile', '"$1" is empty (0 bytes).').replace('$1', () => fileName) };
    }
    if (file.size > MAX_SRT_BYTES) {
        return { ok: false, error: t('errSrtTooLarge', '"$1" exceeds the max subtitle size.').replace('$1', () => fileName) };
    }
    const langHint = detectSrtLangFromFilename(fileName);
    let text = '';
    try {
        if (typeof file.arrayBuffer === 'function') {
            text = decodeSrtArrayBuffer(await file.arrayBuffer(), langHint);
        } else {
            text = await file.text();
        }
    } catch {
        return { ok: false, error: t('errSrtReadFailed', 'Could not read "$1".').replace('$1', () => fileName) };
    }
    const cues = parseSRT(text);
    if (!Array.isArray(cues) || cues.length === 0) {
        return { ok: false, error: t('errSrtNoCues', '"$1" has no valid SRT timestamps (00:00:00,000 --> 00:00:00,000).').replace('$1', () => fileName) };
    }
    return { ok: true, text, cuesCount: cues.length };
}

function detectSrtLangFromFilename(fileName) {
    if (typeof fileName !== 'string') return '';
    const stem = stripFileExt(fileName).toLowerCase();
    const standaloneKey = stem.trim().replace(/_/g, '-');
    if (Object.prototype.hasOwnProperty.call(SRT_LANG_ALIAS_MAP, standaloneKey)) {
        return SRT_LANG_ALIAS_MAP[standaloneKey];
    }
    const m = stem.match(SRT_LANG_SUFFIX_RE);
    const rawTag = m && (m[2] || m[3]);
    if (rawTag) {
        const k = rawTag.toLowerCase().replace(/_/g, '-');
        return Object.prototype.hasOwnProperty.call(SRT_LANG_ALIAS_MAP, k) ? SRT_LANG_ALIAS_MAP[k] : '';
    }
    const anyM = findLastAnywhereSrtLang(stem);
    if (anyM && anyM[1]) {
        const k = anyM[1].toLowerCase().replace(/_/g, '-');
        return Object.prototype.hasOwnProperty.call(SRT_LANG_ALIAS_MAP, k) ? SRT_LANG_ALIAS_MAP[k] : '';
    }
    return '';
}

function formatSrtTimestamp(sec) {
    const clamped = Math.max(0, Number.isFinite(sec) ? sec : 0);
    const totalMs = Math.round(clamped * 1000);
    const ms = totalMs % 1000;
    const totalSec = Math.floor(totalMs / 1000);
    const s = totalSec % 60;
    const m = Math.floor(totalSec / 60) % 60;
    const h = Math.floor(totalSec / 3600);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function buildAutoRomajiSrtFromJa(jaSrtText) {
    const cues = parseSRT(jaSrtText);
    if (!Array.isArray(cues) || cues.length === 0) return '';
    const outBlocks = [];
    for (let i = 0; i < cues.length; i++) {
        const cue = cues[i];
        let src = String(cue.rawJoined || '');
        src = src.replace(/<br\s*\/?>/gi, '\n');
        // Prefer <rt> furigana reading inside <ruby>...</ruby> blocks
        src = src.replace(/<ruby\b[^>]*>([\s\S]*?)<\/ruby>/gi, (_, inner) => {
            const rts = [];
            inner.replace(/<rt\b[^>]*>([\s\S]*?)<\/rt>/gi, (_2, rtTxt) => {
                rts.push(rtTxt.replace(/<[^>]+>/g, '').trim());
                return '';
            });
            return rts.length > 0 ? rts.join('') : inner.replace(/<[^>]+>/g, '');
        });
        src = src.replace(/<\/?(?:ruby|rt|rp|b|i|u|br|font)\b[^>]*>/gi, '');
        // Only auto-generate Romaji when zero unannotated Kanji remain (pure kana or ruby-annotated)
        if (/[\u4e00-\u9faf\u3400-\u4dbf]/.test(src)) return '';
        const romLines = src.split('\n').map((line) => transliterateKanaToRomaji(line).trim()).filter(Boolean);
        if (romLines.length === 0) return '';
        const prefix = (cue.singer && cue.singer !== 'n') ? `[${cue.singer.toUpperCase()}] ` : '';
        outBlocks.push(`${cue.cueNo || (i + 1)}\n${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}\n${prefix}${romLines.join('\n')}`);
    }
    return outBlocks.join('\n\n') + '\n';
}

function buildTextPauseCurve24(rawJoined) {
    const plain = String(rawJoined || '')
        .replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, '')
        .replace(/<br\s*\/?>/gi, ' | ')
        .replace(/<\/?(?:ruby|rt|rp|b|i|u|br|font)\b[^>]*>/gi, '')
        .trim();
    if (!plain) return null;
    const weights = [];
    for (const ch of plain) {
        if (ch === '|' || '。！？!?…'.includes(ch)) weights.push(0.15);
        else if ('、，,;；:：'.includes(ch)) weights.push(0.25);
        else if (/\s/.test(ch)) weights.push(0.35);
        else weights.push(1.0);
    }
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return null;
    const cum = [0];
    let acc = 0;
    for (let i = 0; i < weights.length; i++) {
        acc += weights[i];
        cum.push(acc / total);
    }
    const curve = [];
    for (let s = 1; s <= 24; s++) {
        const target = s / 24;
        let idx = 0;
        while (idx < cum.length - 1 && cum[idx + 1] < target) idx++;
        const span = Math.max(1e-6, cum[idx + 1] - cum[idx]);
        const frac = Math.min(1, Math.max(0, (target - cum[idx]) / span));
        const charProgress = (idx + frac) / weights.length;
        curve.push(Math.max(0, Math.min(100, Math.round(charProgress * 100))));
    }
    return curve;
}

async function decodeAudioBufferFromBlob(audioBlob) {
    const Ctx = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
    if (!Ctx || !audioBlob || audioBlob.size > 60 * 1024 * 1024) return null;
    let ctx = null;
    try {
        const arr = await audioBlob.arrayBuffer();
        ctx = new Ctx();
        const decoded = await ctx.decodeAudioData(arr);
        return decoded;
    } catch {
        return null;
    } finally {
        if (ctx && typeof ctx.close === 'function') {
            try { await ctx.close(); } catch {}
        }
    }
}

async function probeAudioBlobDuration(audioBlob, preDecodedBuffer = null) {
    if (preDecodedBuffer && Number.isFinite(preDecodedBuffer.duration) && preDecodedBuffer.duration > 0) {
        return preDecodedBuffer.duration;
    }
    if (!audioBlob || typeof URL?.createObjectURL !== 'function' || typeof Audio !== 'function') return 0;
    const url = URL.createObjectURL(audioBlob);
    return new Promise((resolve) => {
        const tmp = new Audio();
        tmp.preload = 'metadata';
        let settled = false;
        let infinitySeeking = false;
        const done = (val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            tmp.onloadedmetadata = null;
            tmp.ondurationchange = null;
            tmp.ontimeupdate = null;
            tmp.onerror = null;
            try { tmp.removeAttribute('src'); tmp.load(); } catch {}
            try { URL.revokeObjectURL(url); } catch {}
            resolve(val);
        };
        const tryReadFinite = () => {
            if (Number.isFinite(tmp.duration) && tmp.duration > 0) {
                done(tmp.duration);
                return true;
            }
            return false;
        };
        const timer = setTimeout(() => done(0), 6000);
        tmp.ondurationchange = () => { tryReadFinite(); };
        tmp.ontimeupdate = () => {
            if (infinitySeeking) tryReadFinite();
        };
        tmp.onloadedmetadata = () => {
            if (tryReadFinite()) return;
            if (tmp.duration === Infinity && !infinitySeeking) {
                infinitySeeking = true;
                try { tmp.currentTime = 1e101; } catch { done(0); }
            }
        };
        tmp.onerror = () => done(0);
        tmp.src = url;
    });
}

async function buildCustomKaraokeEntry(srtMap, audioBlob = null, { skipPcmDecode = false } = {}) {
    const preferredOrder = ['ja', 'romaji', 'en', 'ko', 'zh', 'id'];
    let primaryText = '';
    for (const lang of preferredOrder) {
        if (srtMap && srtMap[lang]) {
            primaryText = srtMap[lang];
            break;
        }
    }
    const cues = parseSRT(primaryText);
    if (!cues || cues.length === 0) return { karaokeData: null, decodedAudio: null };

    const lines = [];
    for (const cue of cues) {
        const s = cue.singer || 'n';
        const last = lines[lines.length - 1];
        if (last && last.singer === s && cue.cueNo === last.to + 1) {
            last.to = cue.cueNo;
        } else {
            lines.push({ from: cue.cueNo, to: cue.cueNo, singer: s });
        }
    }

    const decodedAudio = skipPcmDecode ? null : await decodeAudioBufferFromBlob(audioBlob);
    const sr = decodedAudio ? decodedAudio.sampleRate : 0;
    const ch0 = decodedAudio ? decodedAudio.getChannelData(0) : null;
    const curves = {};

    for (const cue of cues) {
        if (Array.isArray(cue.wordTimings) && cue.wordTimings.length >= 2) {
            const wtCurve = [];
            let prev = 0;
            const dur = Math.max(0.05, cue.end - cue.start);
            for (let k = 1; k <= 32; k++) {
                const tSample = cue.start + (k / 32) * dur;
                const p = computeWordTimingProgress(cue.wordTimings, tSample);
                const val = Math.max(prev, Math.min(100, Math.round((p || 0) * 100)));
                wtCurve.push(val);
                prev = val;
            }
            curves[cue.cueNo] = wtCurve;
            continue;
        }
        const textCurve = buildTextPauseCurve24(cue.rawJoined);
        let audioCurve = null;
        if (ch0 && sr > 0 && cue.end > cue.start) {
            const startIdx = Math.max(0, Math.floor(cue.start * sr));
            const endIdx = Math.min(ch0.length, Math.floor(cue.end * sr));
            const totalSamples = endIdx - startIdx;
            if (totalSamples >= 240) {
                const energies = [];
                const step = totalSamples / 24;
                for (let b = 0; b < 24; b++) {
                    const bStart = startIdx + Math.floor(b * step);
                    const bEnd = Math.min(endIdx, startIdx + Math.floor((b + 1) * step));
                    const stride = Math.max(1, Math.floor((bEnd - bStart) / 64));
                    let sumSq = 0;
                    let cnt = 0;
                    for (let idx = bStart; idx < bEnd; idx += stride) {
                        const v = ch0[idx];
                        sumSq += v * v;
                        cnt++;
                    }
                    const rms = cnt > 0 ? Math.sqrt(sumSq / cnt) : 0;
                    energies.push(Math.max(0.18, rms));
                }
                const sumE = energies.reduce((a, b) => a + b, 0);
                if (sumE > 0) {
                    let run = 0;
                    audioCurve = energies.map((e) => {
                        run += e;
                        return Math.max(0, Math.min(100, Math.round((run / sumE) * 100)));
                    });
                }
            }
        }

        if (audioCurve && textCurve) {
            let prev = 0;
            curves[cue.cueNo] = audioCurve.map((av, i) => {
                const val = Math.max(prev, Math.min(100, Math.round(0.6 * av + 0.4 * textCurve[i])));
                prev = val;
                return val;
            });
        } else if (audioCurve || textCurve) {
            curves[cue.cueNo] = audioCurve || textCurve;
        }
    }

    return { karaokeData: { lines, curves }, decodedAudio };
}

function pickValidCoverBlob(coverFile) {
    if (!isAllowedRasterImageFile(coverFile)) return null;
    return coverFile.size <= MAX_IMAGE_BYTES ? coverFile : null;
}

function pickValidMvBlob(mvFile) {
    if (!mvFile || !(mvFile instanceof Blob)) return null;
    const mvExt = getFileExtLower(mvFile.name || '');
    return (MV_EXTENSIONS.includes(mvExt) && mvFile.size <= getEffectiveMaxMvBytes()) ? mvFile : null;
}

async function buildSrtMapFromFilesMap(srtFilesMap, fallbackSrtFile = null) {
    const srtMap = {};
    if (srtFilesMap && typeof srtFilesMap === 'object') {
        for (const lang of SUB_LANGS) {
            const entry = srtFilesMap[lang];
            if (!entry) continue;
            if (typeof entry.text === 'string' && parseSRT(entry.text).length > 0) {
                srtMap[lang] = entry.text;
            } else if (entry instanceof Blob) {
                const res = await validateAndReadSrtFile(entry);
                if (res.ok) srtMap[lang] = res.text;
            }
        }
    }
    if (Object.keys(srtMap).length === 0 && fallbackSrtFile && fallbackSrtFile instanceof Blob) {
        const res = await validateAndReadSrtFile(fallbackSrtFile);
        if (res.ok) {
            const guessed = detectSrtLangFromFilename(fallbackSrtFile.name) || uiLanguage || 'ja';
            srtMap[guessed] = res.text;
        }
    }
    if (srtMap.ja && !srtMap.romaji) {
        const autoRo = buildAutoRomajiSrtFromJa(srtMap.ja);
        if (autoRo) srtMap.romaji = autoRo;
    }
    return srtMap;
}

function applyIdbSongRuntime({ id, title, artist, audioBlob, coverBlob, mvBlob, srtMap, karaokeData, durationSec, defaultBgKey = '', audioSha256 = '', audioSize = 0, coverSha256 = '', mvSha256 = '', preserveAudioUrl = '', preserveMvUrl = '' }) {
    inlineSrtRegistry.delete(`idb-srt:${id}`);
    subtitleCache.delete(`idb-srt:${id}`);
    for (const lang of SUB_LANGS) {
        const oldKey = `idb-srt:${id}:${lang}`;
        inlineSrtRegistry.delete(oldKey);
        subtitleCache.delete(oldKey);
    }
    delete karaokeMap[`idb-audio:${id}`];
    if (karaokeData) {
        const validated = validateKaraokeData({ songs: { [`idb-audio:${id}`]: karaokeData } });
        if (validated[`idb-audio:${id}`]) {
            karaokeMap[`idb-audio:${id}`] = validated[`idb-audio:${id}`];
        }
    }

    const prevUrls = idbSongObjectUrls.get(id) || [];
    const audioUrl = preserveAudioUrl || URL.createObjectURL(audioBlob);
    const coverUrl = coverBlob ? URL.createObjectURL(coverBlob) : '';
    const mvUrl = preserveMvUrl || (mvBlob ? URL.createObjectURL(mvBlob) : '');
    idbSongObjectUrls.set(id, [audioUrl, coverUrl, mvUrl].filter(Boolean));

    const subtitle = {};
    for (const lang of SUB_LANGS) {
        if (srtMap[lang]) {
            const key = `idb-srt:${id}:${lang}`;
            subtitle[lang] = key;
            inlineSrtRegistry.set(key, srtMap[lang]);
        }
    }

    const songObj = {
        customKey: `idb-song:${id}`,
        title,
        artist,
        musicFile: audioUrl,
        rawMusicFile: `idb-audio:${id}`,
        coverImage: coverUrl,
        mv: mvUrl,
        durationSec: durationSec > 0 ? durationSec : undefined,
        defaultBgKey: typeof defaultBgKey === 'string' ? defaultBgKey.trim() : '',
        subtitle,
        genericSubtitle: '',
        default: true,
        isCustomMedia: true,
        isIdbCustom: true,
        idbId: id,
        audioSha256,
        audioSize: audioSize || (audioBlob ? audioBlob.size : 0),
        coverSha256,
        mvSha256,
        _idbSrtMap: srtMap || null
    };
    return { songObj, prevUrls };
}

const weMvAudioProbeCache = new Map();
function probeMediaUrlHasAudioTrack(url, { useCache = true } = {}) {
    if (!url || typeof document === 'undefined') return Promise.resolve(true);
    if (useCache && weMvAudioProbeCache.has(url)) return Promise.resolve(weMvAudioProbeCache.get(url));
    return new Promise((resolve) => {
        const v = document.createElement('video');
        v.muted = true;
        v.preload = 'auto';
        v.playsInline = true;
        let settled = false;
        let timer = null;
        let poll = null;
        const done = (ok, cacheable = true) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            clearInterval(poll);
            v.onloadedmetadata = null;
            v.onloadeddata = null;
            v.onended = null;
            v.onerror = null;
            try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
            if (useCache && cacheable) weMvAudioProbeCache.set(url, ok);
            resolve(ok);
        };
        if (v.audioTracks && typeof v.audioTracks.length === 'number') {
            v.onloadedmetadata = () => {
                if (v.audioTracks.length === 0) done(false, true);
            };
        }
        if (!('webkitAudioDecodedByteCount' in v) && !(v.audioTracks && typeof v.audioTracks.length === 'number')) {
            done(true, false);
            return;
        }
        timer = setTimeout(() => {
            if (v.currentTime > 0) done((v.webkitAudioDecodedByteCount || 0) > 0, true);
            else done(true, false);
        }, 5000);
        poll = setInterval(() => {
            if ((v.webkitAudioDecodedByteCount || 0) > 0) done(true, true);
            else if (v.currentTime > 2.5) done(false, true);
        }, 100);
        v.onended = () => done((v.webkitAudioDecodedByteCount || 0) > 0, true);
        v.onloadeddata = () => {
            v.play().catch((err) => {
                if ((v.webkitAudioDecodedByteCount || 0) > 0) {
                    done(true, true);
                } else if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
                    done(true, false);
                } else {
                    done(false, false);
                }
            });
        };
        v.onerror = () => done(false, false);
        v.src = url;
    });
}

async function probeBlobHasAudioTrack(blob) {
    if (!blob || typeof URL?.createObjectURL !== 'function') return true;
    const url = URL.createObjectURL(blob);
    try {
        return await probeMediaUrlHasAudioTrack(url, { useCache: false });
    } finally {
        try { URL.revokeObjectURL(url); } catch {}
    }
}

let songUploadChain = Promise.resolve();
function addIdbCustomSong(opts) {
    const run = () => addIdbCustomSongImpl(opts);
    const next = songUploadChain.then(run, run);
    songUploadChain = next.catch(() => null);
    return next;
}

async function findDuplicateCustomSongByAudio(audioSha256, audioSize, excludeId = '') {
    if (!audioSha256 || !audioSize) return null;
    for (const s of [...diskCustomSongs, ...idbCustomSongs, ...builtinMasterSongs]) {
        if (!s) continue;
        const sid = s.diskId || s.idbId || '';
        const sKey = getSongKey(s);
        const builtinKey = (!sid && (s.builtinOrigKey || s.musicFile)) ? normBuiltinKey(s.builtinOrigKey || s.musicFile) : '';
        if (excludeId && (sid === excludeId || sKey === excludeId || (builtinKey && builtinKey === normBuiltinKey(excludeId)))) continue;
        if (permanentlyDeletedSongKeys.has(sKey)) continue;
        let sSha = typeof s.audioSha256 === 'string' ? s.audioSha256 : '';
        let sSz = Number(s.audioSize) || 0;
        if ((!sSha || !sSz) && !s.isIdbCustom && s.musicFile) {
            const h = await fetchUrlSha256AndSize(s.musicFile);
            if (h) {
                sSha = h.sha256;
                sSz = h.size;
                s.audioSha256 = sSha;
                s.audioSize = sSz;
            }
        }
        if (sSha === audioSha256 && sSz === audioSize) return s;
    }
    if (!isHttpOrigin()) {
        const rawIdbSongs = await idbGetAll('custom_songs').catch(() => []);
        for (const rec of (rawIdbSongs || [])) {
            if (!rec || !rec.id || rec.isBuiltinOverride || !(rec.audioBlob instanceof Blob)) continue;
            if (excludeId && rec.id === excludeId) continue;
            if (rec.audioBlob.size !== audioSize) continue;
            const rt = idbCustomSongs.find((x) => x && x.idbId === rec.id);
            if (!rt || permanentlyDeletedSongKeys.has(getSongKey(rt))) continue;
            const sha = rec.audioSha256 || rt.audioSha256 || await computeBlobSha256(rec.audioBlob);
            if (sha === audioSha256) return rt;
        }
    }
    return null;
}

async function addIdbCustomSongImpl({ audioFile: audioFileArg, coverFile = null, mvFile = null, srtFile = null, srtFilesMap = null, title = '', artist = '', defaultBgKey = '', onError = null }) {
    const mvAsAudio = !(audioFileArg instanceof Blob) && mvFile instanceof Blob;
    const audioFile = mvAsAudio ? mvFile : audioFileArg;
    if ((diskCustomSongs.length + idbCustomSongs.length) >= MAX_CUSTOM_SONGS) {
        if (typeof onError === 'function') {
            onError(t('errMaxSongsReached', 'Maximum custom song limit ($1) reached.').replace('$1', () => String(MAX_CUSTOM_SONGS)));
        }
        return null;
    }
    if (!audioFile || !(audioFile instanceof Blob)) return null;
    if (typeof URL?.createObjectURL !== 'function') return null;
    const audioName = audioFile.name || 'file';
    if (audioFile.size === 0) {
        if (typeof onError === 'function') onError(t('errEmptyFile', '"$1" is empty (0 bytes).').replace('$1', () => audioName));
        return null;
    }
    const audioExt = getFileExtLower(audioName);
    if (mvAsAudio) {
        if (!MV_EXTENSIONS.includes(audioExt)) {
            if (typeof onError === 'function') onError(t('errUnsupportedVideo', '"$1" is not a supported video format (.webm).').replace('$1', () => audioName));
            return null;
        }
        const maxMv = getEffectiveMaxMvBytes();
        if (audioFile.size > maxMv) {
            const maxMb = String(Math.round(maxMv / (1024 * 1024)));
            if (typeof onError === 'function') onError(t('errVideoTooLarge', '"$1" exceeds max MV video size ($2 MB).').replace('$1', () => audioName).replace('$2', () => maxMb));
            return null;
        }
    } else {
        if (!AUDIO_EXTENSIONS.includes(audioExt) && !(audioFile.type && audioFile.type.startsWith('audio/'))) {
            if (typeof onError === 'function') onError(t('errUnsupportedAudio', '"$1" is not a supported audio format.').replace('$1', () => audioName));
            return null;
        }
        if (audioFile.size > MAX_AUDIO_BYTES) {
            const maxMb = String(Math.round(MAX_AUDIO_BYTES / (1024 * 1024)));
            if (typeof onError === 'function') onError(t('errAudioTooLarge', '"$1" exceeds max audio size ($2 MB).').replace('$1', () => audioName).replace('$2', () => maxMb));
            return null;
        }
    }

    let validCoverBlob = null;
    if (coverFile) {
        const coverCheck = validatePickedMediaFile(coverFile, 'cover');
        if (!coverCheck.ok) {
            if (typeof onError === 'function') onError(coverCheck.error);
            return null;
        }
        validCoverBlob = pickValidCoverBlob(coverFile);
        if (!validCoverBlob || !(await probeImageBlobValid(validCoverBlob))) {
            if (typeof onError === 'function') {
                onError(t('errUnsupportedImage', '"$1" is not a supported image format.').replace('$1', () => coverFile.name || 'image'));
            }
            return null;
        }
    }
    let validMvBlob = null;
    if (mvFile) {
        if (!mvAsAudio) {
            const mvCheck = validatePickedMediaFile(mvFile, 'mv');
            if (!mvCheck.ok) {
                if (typeof onError === 'function') onError(mvCheck.error);
                return null;
            }
        }
        validMvBlob = pickValidMvBlob(mvFile);
        if (!validMvBlob || !(await probeVideoBlobValid(validMvBlob))) {
            if (typeof onError === 'function') {
                onError(t('errCorruptVideo', 'Could not decode MV video "$1" (corrupt or unsupported WebM video stream).').replace('$1', () => mvFile.name || 'video'));
            }
            return null;
        }
    }
    if (mvAsAudio && !(await probeBlobHasAudioTrack(audioFile))) {
        if (typeof onError === 'function') {
            onError(t('errMvNoAudio', 'The MV "$1" has no audio track. Add a separate audio file.').replace('$1', () => audioFile.name || 'video'));
        }
        return null;
    }
    const srtMap = await buildSrtMapFromFilesMap(srtFilesMap, srtFile);

    const probedDuration = await probeAudioBlobDuration(audioFile, null);
    if (typeof Audio === 'function' && (!Number.isFinite(probedDuration) || probedDuration <= 0)) {
        if (typeof onError === 'function') {
            onError(t('errCorruptAudio', 'Could not decode audio file (corrupt or unsupported audio stream).'));
        }
        return null;
    }
    const { karaokeData } = await buildCustomKaraokeEntry(srtMap, audioFile, { skipPcmDecode: probedDuration > 900 });

    const id = `song-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const cleanTitle = (typeof title === 'string' && title.trim())
        ? title.trim().slice(0, 80)
        : (stripFileExt(audioFile.name || '') || 'Custom Track');
    const cleanArtist = typeof artist === 'string' ? artist.trim().slice(0, 80) : '';
    const cleanDefaultBgKey = typeof defaultBgKey === 'string' ? defaultBgKey.trim().slice(0, 260) : '';

    const audioSha256Pre = await computeBlobSha256(audioFile);
    if (audioSha256Pre) {
        const dupSong = await findDuplicateCustomSongByAudio(audioSha256Pre, audioFile.size);
        if (dupSong) {
            const dupKey = getSongKey(dupSong);
            if (dupKey && deletedSongKeys.has(dupKey)) {
                restoreSongByKey(dupKey);
                return dupSong;
            }
            if (typeof onError === 'function') {
                onError(t('errDuplicateSong', 'This exact song is already in your library ("$1").').replace('$1', () => String(getDisplayTitle(dupSong) || 'Song')));
            }
            return null;
        }
    }

    if (localDiskApiAvailable) {
        const uploadedPaths = [];
        let failStep = 'upload audio';
        try {
            const musicKind = mvAsAudio ? 'mv' : 'audio';
            const musicMeta = await uploadFileToDiskServerMeta(musicKind, audioFile, ensureFileNameExt(audioFile.name || cleanTitle, audioFile.type, musicKind));
            const musicPath = musicMeta.path;
            if (!musicMeta.deduplicated) uploadedPaths.push(musicPath);
            let coverPath = '';
            if (validCoverBlob) {
                failStep = 'upload cover';
                const coverMeta = await uploadFileToDiskServerMeta('cover', validCoverBlob, ensureFileNameExt(validCoverBlob.name || cleanTitle, validCoverBlob.type, 'cover'));
                coverPath = coverMeta.path;
                if (!coverMeta.deduplicated) uploadedPaths.push(coverPath);
            }
            let mvPath = '';
            if (mvAsAudio) {
                mvPath = musicPath;
            } else if (validMvBlob) {
                failStep = 'upload mv';
                const mvMeta = await uploadFileToDiskServerMeta('mv', validMvBlob, ensureFileNameExt(validMvBlob.name || cleanTitle, validMvBlob.type, 'mv'));
                mvPath = mvMeta.path;
                if (!mvMeta.deduplicated) uploadedPaths.push(mvPath);
            }
            const subtitlePaths = Object.create(null);
            for (const lang of SUB_LANGS) {
                if (!srtMap[lang]) continue;
                failStep = `upload subtitle (${lang})`;
                const pickedEntry = srtFilesMap && srtFilesMap[lang];
                const subBlob = new Blob([srtMap[lang]], { type: 'text/plain;charset=utf-8' });
                const subExt = (pickedEntry && typeof pickedEntry.name === 'string' && /\.ass$/i.test(pickedEntry.name)) ? 'ass' : 'srt';
                const subMeta = await uploadFileToDiskServerMeta('subtitle', subBlob, `${cleanTitle}_${lang}.${subExt}`);
                if (!subMeta.deduplicated) uploadedPaths.push(subMeta.path);
                subtitlePaths[lang] = subMeta.path;
            }
            failStep = 'register song';
            const regRes = await fetch('/api/custom/song', {
                method: 'POST',
                headers: apiFetchHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({
                    title: cleanTitle,
                    artist: cleanArtist,
                    audioName: audioFile.name || cleanTitle,
                    mvAsAudio: Boolean(mvAsAudio),
                    musicFile: musicPath,
                    coverImage: coverPath,
                    mv: mvPath,
                    subtitle: subtitlePaths,
                    karaokeData,
                    durationSec: probedDuration > 0 ? probedDuration : 0,
                    defaultBgKey: cleanDefaultBgKey
                })
            });
            if (!regRes.ok) {
                let reason = '';
                if (regRes.status === 409) {
                    let dupTitle = cleanTitle;
                    let dupCode = '';
                    try {
                        const errJson = await regRes.json();
                        dupCode = errJson?.error || '';
                        if (errJson?.existingTitle) dupTitle = errJson.existingTitle;
                    } catch {}
                    if (dupCode === 'duplicate_song') {
                        const dupErr = new Error(t('errDuplicateSong', 'This exact song is already in your library ("$1").').replace('$1', () => String(dupTitle || 'Song')));
                        dupErr.userMessage = dupErr.message;
                        throw dupErr;
                    }
                    reason = dupCode;
                } else {
                    reason = await readApiErrorReason(regRes);
                }
                throw new Error(`register song: HTTP ${regRes.status}${reason ? ` (${reason})` : ''}`);
            }
            const regData = await regRes.json();
            if (!regData || !regData.ok || !regData.entry) throw new Error('register song: Invalid manifest entry');
            failStep = 'build song';
            const songObj = buildDiskSongObj(sanitizePlainObject(regData.entry));
            if (!songObj) throw new Error('build song: Invalid disk song');
            failStep = 'rebuild list';
            diskCustomSongs.push(songObj);
            await rebuildAllMasterSongs({ selectNewKeys: [songObj.customKey] });
            return songObj;
        } catch (err) {
            recordAppError('disk.songSave', err, { step: failStep });
            await cleanupDiskServerPaths(uploadedPaths);
            if (typeof onError === 'function') {
                onError(err?.userMessage || formatDiskSaveError(err, failStep));
            }
            return null;
        }
    }

    if (isHttpOrigin()) {
        if (typeof onError === 'function') {
            onError(t('errSaveSongFailed', 'Failed to save song (check file format, size limit, or max custom song count).'));
        }
        return null;
    }

    const [audioSha256, coverSha256, mvSha256] = await Promise.all([
        audioSha256Pre ? Promise.resolve(audioSha256Pre) : computeBlobSha256(audioFile),
        validCoverBlob ? computeBlobSha256(validCoverBlob) : Promise.resolve(''),
        (!mvAsAudio && validMvBlob) ? computeBlobSha256(validMvBlob) : Promise.resolve('')
    ]);

    const saved = await idbPut('custom_songs', {
        id,
        title: cleanTitle,
        artist: cleanArtist,
        audioName: audioFile.name || cleanTitle,
        mvAsAudio: Boolean(mvAsAudio),
        audioBlob: audioFile,
        coverBlob: validCoverBlob,
        mvBlob: validMvBlob,
        audioSha256,
        audioSize: audioFile.size,
        coverSha256,
        mvSha256,
        srtMap,
        srtText: '',
        karaokeData,
        durationSec: probedDuration > 0 ? probedDuration : 0,
        defaultBgKey: cleanDefaultBgKey,
        createdAt: Date.now()
    });
    if (!saved) {
        if (typeof onError === 'function') {
            onError(lastIdbErrorName === 'QuotaExceededError'
                ? t('errStorageQuota', 'Storage full: could not save "$1". Free space or remove unused custom files.').replace('$1', () => cleanTitle || audioName || 'song')
                : t('errSaveSongFailed', 'Failed to save song (check file format, size limit, or max custom song count).'));
        }
        return null;
    }

    const { songObj } = applyIdbSongRuntime({
        id,
        title: cleanTitle,
        artist: cleanArtist,
        audioBlob: audioFile,
        coverBlob: validCoverBlob,
        mvBlob: validMvBlob,
        srtMap,
        karaokeData,
        durationSec: probedDuration,
        defaultBgKey: cleanDefaultBgKey,
        audioSha256,
        audioSize: audioFile.size,
        coverSha256,
        mvSha256
    });
    idbCustomSongs.push(songObj);
    await rebuildAllMasterSongs({ selectNewKeys: [songObj.customKey] });
    return songObj;
}

async function updateIdbCustomSong(idbId, { audioFile = null, coverFile = null, mvFile = null, removeCover = false, removeMv = false, srtFilesMap = null, title = '', artist = '', defaultBgKey = '', onError = null }) {
    if (!idbId || typeof URL?.createObjectURL !== 'function') return null;
    const existing = await idbGet('custom_songs', idbId);
    if (!existing) return null;

    let nextAudioBlob = existing.audioBlob;
    let nextAudioName = existing.audioName || existing.title || 'Custom Track';
    let finalDuration = Number(existing.durationSec) || 0;
    let preDecodedAudio = null;
    const wasMvAsAudio = Boolean(
        existing.mvAsAudio ||
        (existing.mvBlob && MV_EXTENSIONS.includes(getFileExtLower(existing.audioName || '')))
    );
    let nextMvAsAudio = wasMvAsAudio;
    let mvAudioReplaced = false;

    if (audioFile && audioFile instanceof Blob) {
        const check = validatePickedMediaFile(audioFile, 'audio');
        if (!check.ok) {
            if (typeof onError === 'function') onError(check.error);
            return null;
        }
        nextAudioBlob = audioFile;
        nextAudioName = audioFile.name || existing.audioName || 'Custom Track';
        nextMvAsAudio = false;
    }

    let validCoverBlob = removeCover ? null : (existing.coverBlob || null);
    if (coverFile) {
        const coverCheck = validatePickedMediaFile(coverFile, 'cover');
        if (!coverCheck.ok) {
            if (typeof onError === 'function') onError(coverCheck.error);
            return null;
        }
        const picked = pickValidCoverBlob(coverFile);
        if (!picked || !(await probeImageBlobValid(picked))) {
            if (typeof onError === 'function') {
                onError(t('errUnsupportedImage', '"$1" is not a supported image format.').replace('$1', () => coverFile.name || 'image'));
            }
            return null;
        }
        validCoverBlob = picked;
    }
    let validMvBlob = removeMv ? null : (existing.mvBlob || null);
    if (removeMv && !mvFile && !(audioFile instanceof Blob) && wasMvAsAudio) {
        if (typeof onError === 'function') {
            onError(t('errMvNoAudio', 'The MV "$1" has no audio track. Add a separate audio file.').replace('$1', () => existing.audioName || 'video'));
        }
        return null;
    }
    if (mvFile) {
        const mvCheck = validatePickedMediaFile(mvFile, 'mv');
        if (!mvCheck.ok) {
            if (typeof onError === 'function') onError(mvCheck.error);
            return null;
        }
        const pickedMv = pickValidMvBlob(mvFile);
        if (!pickedMv) {
            if (typeof onError === 'function') {
                onError(t('errUnsupportedVideo', '"$1" is not a supported video format (.webm).').replace('$1', () => mvFile.name || 'video'));
            }
            return null;
        }
        if (!(await probeVideoBlobValid(pickedMv))) {
            if (typeof onError === 'function') {
                onError(t('errCorruptVideo', 'Could not decode MV video "$1" (corrupt or unsupported WebM video stream).').replace('$1', () => mvFile.name || 'video'));
            }
            return null;
        }
        if (!(audioFile instanceof Blob) && wasMvAsAudio) {
            if (!(await probeBlobHasAudioTrack(pickedMv))) {
                if (typeof onError === 'function') {
                    onError(t('errMvNoAudio', 'The MV "$1" has no audio track. Add a separate audio file.').replace('$1', () => pickedMv.name || 'video'));
                }
                return null;
            }
            nextAudioBlob = pickedMv;
            nextAudioName = pickedMv.name || existing.audioName || 'Custom Track';
            nextMvAsAudio = true;
            mvAudioReplaced = true;
        }
        validMvBlob = pickedMv;
    }
    if (!nextAudioBlob) return null;
    let nextAudioShaPre = '';
    if (audioFile instanceof Blob || mvAudioReplaced) {
        nextAudioShaPre = await computeBlobSha256(nextAudioBlob);
        if (nextAudioShaPre) {
            const dupSong = await findDuplicateCustomSongByAudio(nextAudioShaPre, nextAudioBlob.size, idbId);
            if (dupSong) {
                if (typeof onError === 'function') {
                    onError(t('errDuplicateSong', 'This exact song is already in your library ("$1").').replace('$1', () => String(getDisplayTitle(dupSong) || 'Song')));
                }
                return null;
            }
        }
    }
    const srtMap = await buildSrtMapFromFilesMap(srtFilesMap, null);

    if (audioFile || mvAudioReplaced || finalDuration <= 0) {
        const probed = await probeAudioBlobDuration(nextAudioBlob, null);
        if (typeof Audio === 'function' && (!Number.isFinite(probed) || probed <= 0)) {
            if (typeof onError === 'function') {
                onError(t('errCorruptAudio', 'Could not decode audio file (corrupt or unsupported audio stream).'));
            }
            return null;
        }
        finalDuration = probed;
    }
    const srtChanged = JSON.stringify(srtMap) !== JSON.stringify(existing.srtMap || {});
    const karaokeData = (!audioFile && !mvAudioReplaced && !srtChanged && existing.karaokeData)
        ? existing.karaokeData
        : (await buildCustomKaraokeEntry(srtMap, nextAudioBlob, { skipPcmDecode: finalDuration > 900 })).karaokeData;

    const cleanTitle = (typeof title === 'string' && title.trim())
        ? title.trim().slice(0, 80)
        : (existing.title || stripFileExt(nextAudioName) || 'Custom Track');
    const cleanArtist = typeof artist === 'string' ? artist.trim().slice(0, 80) : '';

    if (!idbCustomSongs.some((s) => s.idbId === idbId)) return null;

    if (isHttpOrigin()) {
        if (typeof onError === 'function') {
            onError(t('errSaveSongFailed', 'Failed to save song (check file format, size limit, or max custom song count).'));
        }
        return null;
    }

    const nextAudioSha256 = (audioFile instanceof Blob || mvAudioReplaced)
        ? (nextAudioShaPre || await computeBlobSha256(nextAudioBlob))
        : (typeof existing.audioSha256 === 'string' ? existing.audioSha256 : '');
    const nextAudioSize = nextAudioBlob instanceof Blob ? nextAudioBlob.size : (Number(existing.audioSize) || 0);
    const nextCoverSha256 = removeCover
        ? ''
        : (coverFile ? await computeBlobSha256(validCoverBlob) : (typeof existing.coverSha256 === 'string' ? existing.coverSha256 : ''));
    const nextMvSha256 = (removeMv || nextMvAsAudio)
        ? ''
        : (mvFile ? await computeBlobSha256(validMvBlob) : (typeof existing.mvSha256 === 'string' ? existing.mvSha256 : ''));

    const saved = await idbPut('custom_songs', {
        ...existing,
        title: cleanTitle,
        artist: cleanArtist,
        audioName: nextAudioName,
        mvAsAudio: nextMvAsAudio,
        audioBlob: nextAudioBlob,
        coverBlob: validCoverBlob,
        mvBlob: validMvBlob,
        audioSha256: nextAudioSha256,
        audioSize: nextAudioSize,
        coverSha256: nextCoverSha256,
        mvSha256: nextMvSha256,
        srtMap,
        srtText: '',
        karaokeData,
        durationSec: finalDuration > 0 ? finalDuration : 0,
        defaultBgKey: typeof defaultBgKey === 'string' ? defaultBgKey.trim().slice(0, 260) : '',
        updatedAt: Date.now()
    });
    if (!saved) {
        if (typeof onError === 'function') {
            onError(lastIdbErrorName === 'QuotaExceededError'
                ? t('errStorageQuota', 'Storage full: could not save "$1". Free space or remove unused custom files.').replace('$1', () => cleanTitle || nextAudioName || 'song')
                : t('errSaveSongFailed', 'Failed to save song (check file format, size limit, or max custom song count).'));
        }
        return null;
    }
    if (!idbCustomSongs.some((s) => s.idbId === idbId)) {
        idbDelete('custom_songs', idbId);
        return null;
    }

    const isNowActive = Boolean(playlist[currentIndex] && playlist[currentIndex].idbId === idbId);
    const audioChanged = Boolean(audioFile || mvAudioReplaced);
    const mvChanged = Boolean(mvFile || removeMv);
    const activeAudioUrl = (isNowActive && !audioChanged && playlist[currentIndex]?.musicFile) ? playlist[currentIndex].musicFile : '';
    const activeMvUrl = (isNowActive && !mvChanged && playlist[currentIndex]?.mv) ? playlist[currentIndex].mv : '';

    const { songObj, prevUrls } = applyIdbSongRuntime({
        id: idbId,
        title: cleanTitle,
        artist: cleanArtist,
        audioBlob: nextAudioBlob,
        coverBlob: validCoverBlob,
        mvBlob: validMvBlob,
        srtMap,
        karaokeData,
        durationSec: finalDuration,
        defaultBgKey: typeof defaultBgKey === 'string' ? defaultBgKey.trim().slice(0, 260) : '',
        audioSha256: nextAudioSha256,
        audioSize: nextAudioSize,
        coverSha256: nextCoverSha256,
        mvSha256: nextMvSha256,
        preserveAudioUrl: activeAudioUrl,
        preserveMvUrl: activeMvUrl
    });
    const idxInList = idbCustomSongs.findIndex((s) => s.idbId === idbId);
    if (idxInList >= 0) idbCustomSongs[idxInList] = songObj;
    else idbCustomSongs.push(songObj);

    try {
        await rebuildAllMasterSongs();
        const activeIdx = playlist.findIndex((s) => s && s.idbId === idbId);
        await refreshEditedActiveSongUi(activeIdx, isNowActive, audioChanged, mvChanged);
    } finally {
        prevUrls
            .filter((u) => u && u !== activeAudioUrl && u !== activeMvUrl)
            .forEach((u) => { try { URL.revokeObjectURL(u); } catch {} });
    }
    return songObj;
}

async function refreshEditedActiveSongUi(activeIdx, isNowActive, audioChanged, mvChanged) {
    if (!isNowActive || activeIdx < 0) return;
    if (!audioChanged && !mvChanged) {
        currentIndex = activeIdx;
        const activeSong = playlist[currentIndex];
        applyMarquee(trackTitle, getDisplayTitle(activeSong));
        applyMarquee(trackArtist, getDisplayArtist(activeSong));
        if (coverImg && coverFallback) {
            if (activeSong.coverImage) {
                coverImg.onerror = () => {
                    coverImg.style.display = 'none';
                    coverFallback.style.display = 'flex';
                    if (coverBlur) coverBlur.style.backgroundImage = 'none';
                };
                coverImg.onload = () => {
                    coverImg.style.display = 'block';
                    coverFallback.style.display = 'none';
                };
                coverImg.src = encodeRelativeAssetUrl(activeSong.coverImage);
                coverImg.style.display = 'block';
                coverFallback.style.display = 'none';
            } else {
                coverImg.onerror = null;
                coverImg.onload = null;
                coverImg.removeAttribute('src');
                coverImg.style.display = 'none';
                coverFallback.style.display = 'flex';
            }
        } else if (coverImg) {
            coverImg.src = activeSong.coverImage ? encodeRelativeAssetUrl(activeSong.coverImage) : '';
        }
        if (coverBlur) coverBlur.style.backgroundImage = activeSong.coverImage ? sanitizeCssUrlValue(activeSong.coverImage) : 'none';
        updateLangButtonVisibility({ skipReload: true });
        await updateSubtitlesData();
        if (typeof updateMediaSessionMetadata === 'function') updateMediaSessionMetadata(activeSong);
        if (typeof applyBackground === 'function') applyBackground();
        if (typeof renderBgGrid === 'function') renderBgGrid();
        renderPlaylist();
        saveState();
    } else if (mvChanged && !audioChanged) {
        const savedTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
        const wasActivePlay = isPlaying;
        const loaded = await loadSong(activeIdx);
        if (loaded) {
            if (savedTime > 0 && (!Number.isFinite(audio.duration) || savedTime < audio.duration)) {
                try { audio.currentTime = savedTime; } catch {}
                syncVideoTime(savedTime, { forceSeek: true });
            }
            if (wasActivePlay && !isWallpaperPaused) playSong();
            else if (wasActivePlay) pauseSong();
        }
    } else {
        const loaded = await loadSong(activeIdx);
        if (loaded) {
            if (isPlaying && !isWallpaperPaused) playSong();
            else if (isPlaying) pauseSong();
        }
    }
}

async function updateDiskCustomSong(diskId, { audioFile = null, coverFile = null, mvFile = null, removeCover = false, removeMv = false, srtFilesMap = null, title = '', artist = '', defaultBgKey = '', onError = null }) {
    if (!diskId || !localDiskApiAvailable) return null;
    const existing = diskCustomSongs.find((s) => s && s.diskId === diskId);
    if (!existing) return null;

    let nextAudioBlob = null;
    let nextAudioName = existing.audioName || existing.title || 'Custom Track';
    let finalDuration = Number(existing.durationSec) || 0;
    const wasMvAsAudio = Boolean(
        existing.mvAsAudio ||
        (existing.mv && existing.musicFile && existing.mv === existing.musicFile)
    );
    let nextMvAsAudio = wasMvAsAudio;
    let mvAudioReplaced = false;

    if (audioFile && audioFile instanceof Blob) {
        const check = validatePickedMediaFile(audioFile, 'audio');
        if (!check.ok) {
            if (typeof onError === 'function') onError(check.error);
            return null;
        }
        nextAudioBlob = audioFile;
        nextAudioName = audioFile.name || nextAudioName;
        nextMvAsAudio = false;
    }

    let validCoverBlob = null;
    if (coverFile) {
        const coverCheck = validatePickedMediaFile(coverFile, 'cover');
        if (!coverCheck.ok) {
            if (typeof onError === 'function') onError(coverCheck.error);
            return null;
        }
        const picked = pickValidCoverBlob(coverFile);
        if (!picked || !(await probeImageBlobValid(picked))) {
            if (typeof onError === 'function') {
                onError(t('errUnsupportedImage', '"$1" is not a supported image format.').replace('$1', () => coverFile.name || 'image'));
            }
            return null;
        }
        validCoverBlob = picked;
    }

    let validMvBlob = null;
    if (removeMv && !mvFile && !(audioFile instanceof Blob) && wasMvAsAudio) {
        if (typeof onError === 'function') {
            onError(t('errMvNoAudio', 'The MV "$1" has no audio track. Add a separate audio file.').replace('$1', () => existing.audioName || 'video'));
        }
        return null;
    }
    if (mvFile) {
        const mvCheck = validatePickedMediaFile(mvFile, 'mv');
        if (!mvCheck.ok) {
            if (typeof onError === 'function') onError(mvCheck.error);
            return null;
        }
        const pickedMv = pickValidMvBlob(mvFile);
        if (!pickedMv) {
            if (typeof onError === 'function') {
                onError(t('errUnsupportedVideo', '"$1" is not a supported video format (.webm).').replace('$1', () => mvFile.name || 'video'));
            }
            return null;
        }
        if (!(await probeVideoBlobValid(pickedMv))) {
            if (typeof onError === 'function') {
                onError(t('errCorruptVideo', 'Could not decode MV video "$1" (corrupt or unsupported WebM video stream).').replace('$1', () => mvFile.name || 'video'));
            }
            return null;
        }
        if (!(audioFile instanceof Blob) && wasMvAsAudio) {
            if (!(await probeBlobHasAudioTrack(pickedMv))) {
                if (typeof onError === 'function') {
                    onError(t('errMvNoAudio', 'The MV "$1" has no audio track. Add a separate audio file.').replace('$1', () => pickedMv.name || 'video'));
                }
                return null;
            }
            nextAudioBlob = pickedMv;
            nextAudioName = pickedMv.name || nextAudioName;
            nextMvAsAudio = true;
            mvAudioReplaced = true;
        }
        validMvBlob = pickedMv;
    }

    const audioProbeBlob = nextAudioBlob;
    if (audioProbeBlob) {
        const nextSha = await computeBlobSha256(audioProbeBlob);
        if (nextSha) {
            const dupSong = await findDuplicateCustomSongByAudio(nextSha, audioProbeBlob.size, diskId);
            if (dupSong) {
                if (typeof onError === 'function') {
                    onError(t('errDuplicateSong', 'This exact song is already in your library ("$1").').replace('$1', () => String(getDisplayTitle(dupSong) || 'Song')));
                }
                return null;
            }
        }
        const probed = await probeAudioBlobDuration(audioProbeBlob, null);
        if (typeof Audio === 'function' && (!Number.isFinite(probed) || probed <= 0)) {
            if (typeof onError === 'function') {
                onError(t('errCorruptAudio', 'Could not decode audio file (corrupt or unsupported audio stream).'));
            }
            return null;
        }
        finalDuration = probed;
    }

    const srtMap = await buildSrtMapFromFilesMap(srtFilesMap, null);
    const prevSubtitleMap = (existing.subtitle && typeof existing.subtitle === 'object') ? existing.subtitle : {};
    const srtChanged = JSON.stringify(Object.keys(srtMap).sort()) !== JSON.stringify(Object.keys(prevSubtitleMap).sort())
        || SUB_LANGS.some((l) => Boolean(srtFilesMap && srtFilesMap[l] && !srtFilesMap[l].existingPath));
    const karaokeData = (!audioFile && !mvAudioReplaced && !srtChanged && existing.karaokeData)
        ? existing.karaokeData
        : (await buildCustomKaraokeEntry(srtMap, audioProbeBlob, { skipPcmDecode: finalDuration > 900 })).karaokeData;

    const cleanTitle = (typeof title === 'string' && title.trim())
        ? title.trim().slice(0, 80)
        : (existing.title || stripFileExt(nextAudioName) || 'Custom Track');
    const cleanArtist = typeof artist === 'string' ? artist.trim().slice(0, 80) : '';

    const uploadedPaths = [];
    try {
        const nextKind = nextMvAsAudio ? 'mv' : 'audio';
        let musicPath = existing.musicFile;
        if (nextAudioBlob) {
            const musicMeta = await uploadFileToDiskServerMeta(nextKind, nextAudioBlob, ensureFileNameExt(nextAudioBlob.name || cleanTitle, nextAudioBlob.type, nextKind));
            musicPath = musicMeta.path;
            if (!musicMeta.deduplicated) uploadedPaths.push(musicPath);
        }

        let coverPath = removeCover ? '' : (existing.coverImage || '');
        if (validCoverBlob) {
            const coverMeta = await uploadFileToDiskServerMeta('cover', validCoverBlob, ensureFileNameExt(validCoverBlob.name || `${cleanTitle}_cover`, validCoverBlob.type, 'cover'));
            coverPath = coverMeta.path;
            if (!coverMeta.deduplicated) uploadedPaths.push(coverPath);
        }

        let mvPath = removeMv ? '' : (existing.mv || '');
        if (nextMvAsAudio) {
            mvPath = musicPath;
        } else if (validMvBlob) {
            const mvMeta = await uploadFileToDiskServerMeta('mv', validMvBlob, ensureFileNameExt(validMvBlob.name || `${cleanTitle}_mv`, validMvBlob.type, 'mv'));
            mvPath = mvMeta.path;
            if (!mvMeta.deduplicated) uploadedPaths.push(mvPath);
        }

        const subtitlePaths = Object.create(null);
        for (const lang of SUB_LANGS) {
            if (!srtMap[lang]) continue;
            const pickedEntry = srtFilesMap && srtFilesMap[lang];
            if (pickedEntry && typeof pickedEntry.existingPath === 'string' && pickedEntry.existingPath === prevSubtitleMap[lang]) {
                subtitlePaths[lang] = pickedEntry.existingPath;
            } else {
                const subBlob = new Blob([srtMap[lang]], { type: 'text/plain;charset=utf-8' });
                const subExt = (pickedEntry && typeof pickedEntry.name === 'string' && /\.ass$/i.test(pickedEntry.name)) ? 'ass' : 'srt';
                const subMeta = await uploadFileToDiskServerMeta('subtitle', subBlob, `${cleanTitle}_${lang}.${subExt}`);
                if (!subMeta.deduplicated) uploadedPaths.push(subMeta.path);
                subtitlePaths[lang] = subMeta.path;
            }
        }

        if (!diskCustomSongs.some((s) => s.diskId === diskId)) {
            await cleanupDiskServerPaths(uploadedPaths);
            return null;
        }

        const regRes = await fetch('/api/custom/song', {
            method: 'POST',
            headers: apiFetchHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
                id: diskId,
                title: cleanTitle,
                artist: cleanArtist,
                audioName: nextAudioName,
                mvAsAudio: nextMvAsAudio,
                musicFile: musicPath,
                coverImage: coverPath,
                mv: mvPath,
                subtitle: subtitlePaths,
                karaokeData,
                durationSec: finalDuration > 0 ? finalDuration : 0,
                defaultBgKey: typeof defaultBgKey === 'string' ? defaultBgKey.trim().slice(0, 260) : ''
            })
        });
        if (!regRes.ok) {
            let reason = '';
            if (regRes.status === 409) {
                let dupTitle = cleanTitle;
                let dupCode = '';
                try {
                    const errJson = await regRes.json();
                    dupCode = errJson?.error || '';
                    if (errJson?.existingTitle) dupTitle = errJson.existingTitle;
                } catch {}
                if (dupCode === 'duplicate_song') {
                    const dupErr = new Error(t('errDuplicateSong', 'This exact song is already in your library ("$1").').replace('$1', () => String(dupTitle || 'Song')));
                    dupErr.userMessage = dupErr.message;
                    throw dupErr;
                }
                reason = dupCode;
            } else {
                reason = await readApiErrorReason(regRes);
            }
            throw new Error(`register song: HTTP ${regRes.status}${reason ? ` (${reason})` : ''}`);
        }
        const regData = await regRes.json();
        if (!regData || !regData.ok || !regData.entry) throw new Error('register song: Invalid manifest entry');
        const songObj = buildDiskSongObj(sanitizePlainObject(regData.entry));
        if (!songObj) throw new Error('build song: Invalid disk song');

        const isNowActive = Boolean(playlist[currentIndex] && playlist[currentIndex].diskId === diskId);
        const audioChanged = Boolean(audioFile || mvAudioReplaced);
        const mvChanged = Boolean(mvFile || removeMv);
        const idxInList = diskCustomSongs.findIndex((s) => s.diskId === diskId);
        if (idxInList >= 0) diskCustomSongs[idxInList] = songObj;
        else diskCustomSongs.push(songObj);

        await rebuildAllMasterSongs();
        const activeIdx = playlist.findIndex((s) => s && s.diskId === diskId);
        await refreshEditedActiveSongUi(activeIdx, isNowActive, audioChanged, mvChanged);
        return songObj;
    } catch (err) {
        console.error('[SongPlayer] Disk update failed:', err);
        await cleanupDiskServerPaths(uploadedPaths);
        if (typeof onError === 'function') {
            onError(err?.userMessage || formatDiskSaveError(err, 'update song'));
        }
        return null;
    }
}

function isBuiltinEditable(song) {
    return Boolean(localDiskApiAvailable && song && !song.isIdbCustom && !song.isDiskCustom && !song.isWeDir && !song.isCustomAudioTrack && (song.builtinOrigKey || song.musicFile));
}

function resolveBuiltinDefaultBgKey(song) {
    if (!song) return '';
    if (typeof song.defaultBgKey === 'string' && song.defaultBgKey) return song.defaultBgKey;
    if (typeof song.default_bg === 'number' && song.default_bg >= 1 && Array.isArray(builtinBackgrounds)) {
        const entry = builtinBackgrounds[song.default_bg - 1];
        if (entry) return getBgBinKey(entry);
    }
    return '';
}

async function updateBuiltinSong(musicKey, payload) {
    if (!musicKey || !localDiskApiAvailable) return null;
    const { audioFile = null, coverFile = null, mvFile = null, removeCover = false, removeMv = false, srtFilesMap = null, title = '', artist = '', defaultBgKey = '', onError = null } = payload;
    const normKey = normBuiltinKey(musicKey);
    const existingIdx = builtinMasterSongs.findIndex((s) => s && normBuiltinKey(s.builtinOrigKey || s.musicFile) === normKey);
    if (existingIdx < 0) return null;
    const existing = builtinMasterSongs[existingIdx];

    let nextAudioBlob = null;
    let finalDuration = Number(existing.durationSec) || 0;
    if (audioFile && audioFile instanceof Blob) {
        const check = validatePickedMediaFile(audioFile, 'audio');
        if (!check.ok) { if (typeof onError === 'function') onError(check.error); return null; }
        const nextAudioSha = await computeBlobSha256(audioFile);
        if (nextAudioSha) {
            const dupSong = await findDuplicateCustomSongByAudio(nextAudioSha, audioFile.size, getSongKey(existing));
            if (dupSong) {
                if (typeof onError === 'function') {
                    onError(t('errDuplicateSong', 'This exact song is already in your library ("$1").').replace('$1', () => String(getDisplayTitle(dupSong) || 'Song')));
                }
                return null;
            }
        }
        const probed = await probeAudioBlobDuration(audioFile, null);
        if (typeof Audio === 'function' && (!Number.isFinite(probed) || probed <= 0)) {
            if (typeof onError === 'function') onError(t('errCorruptAudio', 'Could not decode audio file (corrupt or unsupported audio stream).'));
            return null;
        }
        nextAudioBlob = audioFile;
        finalDuration = probed;
    }

    let validCoverBlob = null;
    if (coverFile) {
        const coverCheck = validatePickedMediaFile(coverFile, 'cover');
        if (!coverCheck.ok) { if (typeof onError === 'function') onError(coverCheck.error); return null; }
        const picked = pickValidCoverBlob(coverFile);
        if (!picked || !(await probeImageBlobValid(picked))) {
            if (typeof onError === 'function') onError(t('errUnsupportedImage', '"$1" is not a supported image format.').replace('$1', () => coverFile.name || 'image'));
            return null;
        }
        validCoverBlob = picked;
    }

    let validMvBlob = null;
    if (mvFile) {
        const mvCheck = validatePickedMediaFile(mvFile, 'mv');
        if (!mvCheck.ok) { if (typeof onError === 'function') onError(mvCheck.error); return null; }
        const pickedMv = pickValidMvBlob(mvFile);
        if (!pickedMv || !(await probeVideoBlobValid(pickedMv))) {
            if (typeof onError === 'function') onError(t('errCorruptVideo', 'Could not decode MV video "$1" (corrupt or unsupported WebM video stream).').replace('$1', () => mvFile.name || 'video'));
            return null;
        }
        validMvBlob = pickedMv;
    }

    const srtMap = await buildSrtMapFromFilesMap(srtFilesMap, null);
    const prevSubtitleMap = (existing.subtitle && typeof existing.subtitle === 'object') ? existing.subtitle : {};
    const cleanTitle = (typeof title === 'string' && title.trim()) ? title.trim().slice(0, 80) : getDisplayTitle(existing);
    const cleanArtist = typeof artist === 'string' ? artist.trim().slice(0, 80) : getDisplayArtist(existing);

    let prospectiveTitle = existing.title;
    if (cleanTitle) {
        if (existing.title && typeof existing.title === 'object') {
            const vals = Object.values(existing.title).map((v) => String(v || '').trim());
            if (!vals.includes(cleanTitle)) {
                prospectiveTitle = { ja: cleanTitle, romaji: cleanTitle, ko: cleanTitle, zh: cleanTitle, id: cleanTitle, en: cleanTitle };
            }
        } else {
            prospectiveTitle = cleanTitle;
        }
    }
    const prospectiveSongKey = getSongKey({ ...existing, title: prospectiveTitle });
    if (prospectiveSongKey) {
        const collidingBuiltin = builtinMasterSongs.find((other, i) => i !== existingIdx && other && getSongKey(other) === prospectiveSongKey);
        if (collidingBuiltin) {
            if (typeof onError === 'function') {
                onError(t('errDuplicateTitle', 'Another built-in song already uses the title "$1".').replace('$1', () => String(cleanTitle)));
            }
            return null;
        }
    }

    const uploadedPaths = [];
    try {
        let musicPath = existing.musicFile;
        if (nextAudioBlob) {
            const musicMeta = await uploadFileToDiskServerMeta('audio', nextAudioBlob, ensureFileNameExt(nextAudioBlob.name || cleanTitle, nextAudioBlob.type, 'audio'));
            musicPath = musicMeta.path;
            if (!musicMeta.deduplicated) uploadedPaths.push(musicPath);
        }

        let coverPath = removeCover ? '' : (existing.coverImage || '');
        if (validCoverBlob) {
            const coverMeta = await uploadFileToDiskServerMeta('cover', validCoverBlob, ensureFileNameExt(validCoverBlob.name || `${cleanTitle}_cover`, validCoverBlob.type, 'cover'));
            coverPath = coverMeta.path;
            if (!coverMeta.deduplicated) uploadedPaths.push(coverPath);
        }

        let mvPath = removeMv ? '' : (existing.mv || '');
        if (validMvBlob) {
            const mvMeta = await uploadFileToDiskServerMeta('mv', validMvBlob, ensureFileNameExt(validMvBlob.name || `${cleanTitle}_mv`, validMvBlob.type, 'mv'));
            mvPath = mvMeta.path;
            if (!mvMeta.deduplicated) uploadedPaths.push(mvPath);
        }

        const subtitlePaths = Object.create(null);
        for (const lang of SUB_LANGS) {
            if (!srtMap[lang]) { subtitlePaths[lang] = ''; continue; }
            const pickedEntry = srtFilesMap && srtFilesMap[lang];
            if (pickedEntry && typeof pickedEntry.existingPath === 'string' && pickedEntry.existingPath === prevSubtitleMap[lang]) {
                subtitlePaths[lang] = pickedEntry.existingPath;
            } else {
                const subBlob = new Blob([srtMap[lang]], { type: 'text/plain;charset=utf-8' });
                const subExt = (pickedEntry && typeof pickedEntry.name === 'string' && /\.ass$/i.test(pickedEntry.name)) ? 'ass' : 'srt';
                const subMeta = await uploadFileToDiskServerMeta('subtitle', subBlob, `${cleanTitle}_${lang}.${subExt}`);
                if (!subMeta.deduplicated) uploadedPaths.push(subMeta.path);
                subtitlePaths[lang] = subMeta.path;
            }
        }

        const res = await fetch('/api/builtin/song', {
            method: 'PUT',
            headers: apiFetchHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
                key: existing.musicFile,
                title: cleanTitle,
                artist: cleanArtist,
                musicFile: musicPath,
                coverImage: coverPath,
                mv: mvPath,
                subtitle: subtitlePaths,
                durationSec: finalDuration > 0 ? finalDuration : 0,
                defaultBgKey: typeof defaultBgKey === 'string' ? defaultBgKey.trim().slice(0, 260) : ''
            })
        });
        if (!res.ok) {
            const reason = await readApiErrorReason(res);
            throw new Error(`update builtin song: HTTP ${res.status}${reason ? ` (${reason})` : ''}`);
        }
        const resData = await res.json();
        if (!resData || !resData.ok || !resData.entry) throw new Error('update builtin song: Invalid entry');
        const updatedSong = { ...resData.entry };
        const oldSongKey = getSongKey(existing);
        const newSongKey = getSongKey(updatedSong);
        const isNowActive = Boolean(playlist[currentIndex] && getSongKey(playlist[currentIndex]) === oldSongKey);
        builtinMasterSongs[existingIdx] = { ...updatedSong, builtinOrigKey: updatedSong.musicFile };
        if (oldSongKey && newSongKey && oldSongKey !== newSongKey) {
            const curPlIdx = playlist.findIndex((s) => s && getSongKey(s) === oldSongKey);
            if (curPlIdx >= 0) playlist[curPlIdx] = { ...playlist[curPlIdx], ...updatedSong };
            if (deletedSongKeys.has(oldSongKey)) { deletedSongKeys.delete(oldSongKey); deletedSongKeys.add(newSongKey); }
            if (permanentlyDeletedSongKeys.has(oldSongKey)) { permanentlyDeletedSongKeys.delete(oldSongKey); permanentlyDeletedSongKeys.add(newSongKey); }
            if (Array.isArray(basePlaylistOrder) && basePlaylistOrder.length > 0) {
                const seenBase = new Set();
                basePlaylistOrder = basePlaylistOrder.map((k) => (k === oldSongKey ? newSongKey : k)).filter((k) => {
                    if (seenBase.has(k)) return false;
                    seenBase.add(k);
                    return true;
                });
            }
            for (const pl of userPlaylists) {
                if (Array.isArray(pl.order)) {
                    const seen = new Set();
                    pl.order = pl.order.map((k) => (k === oldSongKey ? newSongKey : k)).filter((k) => {
                        if (seen.has(k)) return false;
                        seen.add(k);
                        return true;
                    });
                }
                if (pl.prefs && typeof pl.prefs === 'object' && Object.prototype.hasOwnProperty.call(pl.prefs, oldSongKey)) {
                    if (!Object.prototype.hasOwnProperty.call(pl.prefs, newSongKey)) pl.prefs[newSongKey] = pl.prefs[oldSongKey];
                    delete pl.prefs[oldSongKey];
                }
                if (pl.currentSongKey === oldSongKey) pl.currentSongKey = newSongKey;
            }
            if (Array.isArray(userPresets) && userPresets.length > 0) {
                const keyMap = new Map([[oldSongKey, newSongKey]]);
                let pDirty = false;
                userPresets = userPresets.map((p) => {
                    if (!p || !p.state) return p;
                    const remapped = remapTransferStateKeys(p.state, keyMap, new Map());
                    if (remapped && remapped.currentSongKey === oldSongKey) remapped.currentSongKey = newSongKey;
                    pDirty = true;
                    return { ...p, state: remapped || p.state };
                });
                if (pDirty) saveUserPresets();
            }
            saveUserPlaylists();
            saveState();
        }
        await rebuildAllMasterSongs();
        const activeIdx = playlist.findIndex((s) => s && getSongKey(s) === newSongKey);
        await refreshEditedActiveSongUi(activeIdx, isNowActive, Boolean(audioFile), Boolean(mvFile || removeMv));
        return updatedSong;
    } catch (err) {
        console.error('[SongPlayer] Builtin update failed:', err);
        await cleanupDiskServerPaths(uploadedPaths);
        if (typeof onError === 'function') onError(err?.userMessage || formatDiskSaveError(err, 'update song'));
        return null;
    }
}

const pendingAddSongFiles = { audio: null, cover: null, mv: null, removeCover: false, removeMv: false, defaultBgFile: null, removeDefaultBg: false, srts: Object.create(null) };

async function resolveOrAddDefaultBgFile(file, { withMeta = false } = {}) {
    const wrap = (key, newlyAdded = false, addedObj = null, restoredFromBinKey = '') => withMeta ? { key, newlyAdded, addedObj, restoredFromBinKey } : key;
    if (!file || !(file instanceof Blob)) return wrap('');
    const bgSha = await computeBlobSha256(file);
    const bgSize = file.size;
    if (bgSha && bgSize > 0) {
        const match = [...diskCustomBgs, ...idbCustomBgs].find(
            (b) => b && b.fileSha256 === bgSha && Number(b.fileSize) === bgSize && !permanentlyDeletedBgUrls.has(getBgBinKey(b))
        );
        if (match) {
            const k = getBgBinKey(match);
            let restoredFromBinKey = '';
            if (k && deletedBgUrls.has(k)) {
                deletedBgUrls.delete(k);
                restoredFromBinKey = k;
                rebuildAvailableBackgrounds();
                saveState();
            }
            return wrap(k, false, null, restoredFromBinKey);
        }
    }
    const targetList = localDiskApiAvailable ? diskCustomBgs : idbCustomBgs;
    const prevLen = targetList.length;
    const prevDeletedBgUrls = new Set(deletedBgUrls);
    const addedCount = await addIdbCustomBgFiles([file], { selectNewBg: false });
    if (addedCount > 0) {
        const list = localDiskApiAvailable ? diskCustomBgs : idbCustomBgs;
        if (list.length > prevLen) {
            const newest = list[list.length - 1];
            if (newest) return wrap(getBgBinKey(newest), true, newest, '');
        }
    }
    if (bgSha && bgSize > 0) {
        const matchAfter = [...diskCustomBgs, ...idbCustomBgs].find(
            (b) => b && b.fileSha256 === bgSha && Number(b.fileSize) === bgSize
        );
        if (matchAfter) {
            const k = getBgBinKey(matchAfter);
            const restoredFromBinKey = (k && prevDeletedBgUrls.has(k) && !deletedBgUrls.has(k)) ? k : '';
            return wrap(k, false, null, restoredFromBinKey);
        }
    }
    if (addedCount > 0) {
        const restoredKey = [...prevDeletedBgUrls].find((k) => !deletedBgUrls.has(k)) || '';
        if (restoredKey) return wrap(restoredKey, false, null, restoredKey);
    }
    return wrap('');
}
let editingIdbSongId = null;
let editingExistingRec = null;
let isSavingCustomSong = false;

function setAddSongSrtError(msg = '') {
    if (!addSongSrtError) return;
    addSongSrtError.textContent = msg;
    addSongSrtError.style.display = msg ? 'block' : 'none';
}

function updateAddSongFormUI() {
    const isEdit = Boolean(editingIdbSongId && editingExistingRec);
    const noFileTxt = t('addSongNoFile', 'No file chosen');
    const keepTxt = t('keepCurrentFile', 'Current file (keep)');
    if (addSongModalTitle) {
        addSongModalTitle.textContent = isEdit
            ? t('editSongTitle', 'Edit Custom Song')
            : t('addSongModalTitle', 'Add Custom Song');
    }
    if (addSongAudioName) {
        const isMvOnlyEdit = Boolean(
            isEdit &&
            !pendingAddSongFiles.audio &&
            pendingAddSongFiles.mv &&
            (editingExistingRec.mvAsAudio || MV_EXTENSIONS.includes(getFileExtLower(editingExistingRec.audioName || '')))
        );
        const audioTxt = pendingAddSongFiles.audio
            ? pendingAddSongFiles.audio.name
            : (isMvOnlyEdit
                ? t('addSongUsingMvAudio', 'Using audio from MV')
                : (isEdit
                    ? (editingExistingRec.audioName || keepTxt)
                    : (pendingAddSongFiles.mv ? t('addSongUsingMvAudio', 'Using audio from MV') : noFileTxt)));
        addSongAudioName.textContent = audioTxt;
        addSongAudioName.classList.toggle('has-file', Boolean(pendingAddSongFiles.audio || pendingAddSongFiles.mv || isEdit));
    }
    if (addSongAudioClearBtn) {
        addSongAudioClearBtn.style.display = pendingAddSongFiles.audio ? 'inline-flex' : 'none';
    }
    if (addSongCoverName) {
        const hasExistingCover = isEdit && !pendingAddSongFiles.removeCover && Boolean(editingExistingRec.coverBlob || editingExistingRec.coverImage);
        addSongCoverName.textContent = pendingAddSongFiles.cover
            ? pendingAddSongFiles.cover.name
            : (hasExistingCover ? keepTxt : noFileTxt);
        addSongCoverName.classList.toggle('has-file', Boolean(pendingAddSongFiles.cover || hasExistingCover));
        if (addSongCoverClearBtn) {
            addSongCoverClearBtn.style.display = (pendingAddSongFiles.cover || hasExistingCover) ? 'inline-flex' : 'none';
        }
    }
    if (addSongMvName) {
        const hasExistingMv = isEdit && !pendingAddSongFiles.removeMv && Boolean(editingExistingRec.mvBlob || editingExistingRec.mv);
        addSongMvName.textContent = pendingAddSongFiles.mv
            ? pendingAddSongFiles.mv.name
            : (hasExistingMv ? keepTxt : noFileTxt);
        addSongMvName.classList.toggle('has-file', Boolean(pendingAddSongFiles.mv || hasExistingMv));
        if (addSongMvClearBtn) {
            addSongMvClearBtn.style.display = (pendingAddSongFiles.mv || hasExistingMv) ? 'inline-flex' : 'none';
        }
    }
    if (addSongDefaultBgName) {
        const hasExistingDefBg = isEdit && !pendingAddSongFiles.removeDefaultBg && Boolean(editingExistingRec.defaultBgKey);
        addSongDefaultBgName.textContent = pendingAddSongFiles.defaultBgFile
            ? pendingAddSongFiles.defaultBgFile.name
            : (hasExistingDefBg ? keepTxt : noFileTxt);
        addSongDefaultBgName.classList.toggle('has-file', Boolean(pendingAddSongFiles.defaultBgFile || hasExistingDefBg));
        if (addSongDefaultBgClearBtn) {
            addSongDefaultBgClearBtn.style.display = (pendingAddSongFiles.defaultBgFile || hasExistingDefBg) ? 'inline-flex' : 'none';
        }
    }
    if (addSongSrtList) {
        addSongSrtList.innerHTML = '';
        for (const lang of SUB_LANGS) {
            const entry = pendingAddSongFiles.srts[lang];
            if (!entry) continue;
            const chip = document.createElement('span');
            chip.className = 'add-song-srt-chip';
            const label = lang === 'romaji' ? 'RO' : lang.toUpperCase();
            const txt = document.createElement('span');
            txt.textContent = `${label}: ${entry.name}`;
            const rm = document.createElement('button');
            rm.type = 'button';
            rm.className = 'add-song-srt-chip-rm';
            rm.setAttribute('aria-label', `Remove ${label} subtitle`);
            rm.textContent = '×';
            rm.addEventListener('click', (e) => {
                e.stopPropagation();
                delete pendingAddSongFiles.srts[lang];
                updateAddSongFormUI();
            });
            chip.appendChild(txt);
            chip.appendChild(rm);
            addSongSrtList.appendChild(chip);
        }
    }
    if (addSongSaveBtn) {
        addSongSaveBtn.textContent = isEdit
            ? t('saveChangesBtn', 'Save Changes')
            : t('addSongSubmitBtn', 'Add Song');
        const hasTitle = Boolean(addSongTitleInput && addSongTitleInput.value.trim());
        const isExistingMvAsAudio = Boolean(
            isEdit && (
                editingExistingRec.mvAsAudio ||
                (editingExistingRec.mvBlob && MV_EXTENSIONS.includes(getFileExtLower(editingExistingRec.audioName || '')))
            )
        );
        const hasAudio = Boolean(
            pendingAddSongFiles.audio ||
            pendingAddSongFiles.mv ||
            (isEdit && (editingExistingRec.audioBlob || editingExistingRec.musicFile) && !(isExistingMvAsAudio && pendingAddSongFiles.removeMv))
        );
        addSongSaveBtn.disabled = isSavingCustomSong || !hasAudio || !hasTitle;
    }
}

function resetAddSongForm() {
    editingIdbSongId = null;
    editingExistingRec = null;
    pendingAddSongFiles.audio = null;
    pendingAddSongFiles.cover = null;
    pendingAddSongFiles.mv = null;
    pendingAddSongFiles.removeCover = false;
    pendingAddSongFiles.removeMv = false;
    pendingAddSongFiles.defaultBgFile = null;
    pendingAddSongFiles.removeDefaultBg = false;
    pendingAddSongFiles.srts = Object.create(null);
    setAddSongSrtError('');
    if (addSongTitleInput) addSongTitleInput.value = '';
    if (addSongArtistInput) addSongArtistInput.value = '';
    if (addSongAudioInput) addSongAudioInput.value = '';
    if (addSongCoverInput) addSongCoverInput.value = '';
    if (addSongMvInput) addSongMvInput.value = '';
    if (addSongDefaultBgInput) addSongDefaultBgInput.value = '';
    if (addSongSrtInput) addSongSrtInput.value = '';
    closeAddSongOsk('both');
    updateAddSongFormUI();
}

let editSongOpenSeq = 0;
let _addSongReturnFocusEl = null;

function openAddSongModal() {
    if (!addSongModal) return;
    editSongOpenSeq++;
    closeDeleteConfirm(false);
    closeRestoreModal();
    if (typeof closeCreditModal === 'function') closeCreditModal();
    else creditModal?.classList.remove('show');
    _addSongReturnFocusEl = (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) ? document.activeElement : null;
    resetAddSongForm();
    addSongModal.classList.add('show');
    if (addSongTitleInput && typeof addSongTitleInput.focus === 'function') {
        try { addSongTitleInput.focus({ preventScroll: true }); } catch {}
    }
}

async function openEditSongModal(song) {
    const isDiskEdit = Boolean(song && song.isDiskCustom && song.diskId && localDiskApiAvailable);
    const isBuiltinEdit = Boolean(!isDiskEdit && isBuiltinEditable(song));
    const isIdbEdit = Boolean(song && song.isIdbCustom && song.idbId);
    if (!addSongModal || (!isIdbEdit && !isDiskEdit && !isBuiltinEdit)) return;
    const seq = ++editSongOpenSeq;
    closeDeleteConfirm(false);
    closeRestoreModal();
    if (typeof closeCreditModal === 'function') closeCreditModal();
    else creditModal?.classList.remove('show');
    _addSongReturnFocusEl = (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) ? document.activeElement : null;
    resetAddSongForm();
    if (isDiskEdit || isBuiltinEdit) {
        editingIdbSongId = isDiskEdit ? song.diskId : (song.builtinOrigKey || song.musicFile);
        editingExistingRec = isDiskEdit
            ? { ...song, isDiskCustom: true }
            : { ...song, isBuiltinEdit: true, defaultBgKey: resolveBuiltinDefaultBgKey(song) };
        const dispTitle = getDisplayTitle(song);
        const dispArtist = getDisplayArtist(song);
        if (addSongTitleInput) addSongTitleInput.value = dispTitle || '';
        if (addSongArtistInput) addSongArtistInput.value = dispArtist || '';
        const stem = dispTitle || 'subtitle';
        if (song.subtitle && typeof song.subtitle === 'object') {
            await Promise.all(SUB_LANGS.map(async (lang) => {
                const subUrl = song.subtitle[lang];
                if (!subUrl) return;
                try {
                    const text = String(subUrl).startsWith('idb-srt:')
                        ? (inlineSrtRegistry.get(subUrl) || '')
                        : await (async () => {
                            const r = await fetch(subUrl, { cache: 'no-store' });
                            return r.ok ? await r.text() : '';
                        })();
                    if (seq !== editSongOpenSeq || !text.trim()) return;
                    const extMatch = String(subUrl).match(/\.(ass|srt|lrc)$/i);
                    const ext = extMatch ? extMatch[1].toLowerCase() : 'srt';
                    pendingAddSongFiles.srts[lang] = { name: `${stem}_${lang}.${ext}`, text, existingPath: subUrl };
                } catch {}
            }));
        }
        if (seq !== editSongOpenSeq) return;
        updateAddSongFormUI();
        addSongModal.classList.add('show');
        if (addSongTitleInput && typeof addSongTitleInput.focus === 'function') {
            try { addSongTitleInput.focus({ preventScroll: true }); } catch {}
        }
        return;
    }
    const rec = await idbGet('custom_songs', song.idbId);
    if (seq !== editSongOpenSeq) return;
    if (!rec) return;
    editingIdbSongId = song.idbId;
    editingExistingRec = rec;
    if (addSongTitleInput) addSongTitleInput.value = rec.title || '';
    if (addSongArtistInput) addSongArtistInput.value = rec.artist || '';
    if (rec.srtMap && typeof rec.srtMap === 'object') {
        const stem = rec.title || 'subtitle';
        for (const lang of SUB_LANGS) {
            if (typeof rec.srtMap[lang] === 'string' && rec.srtMap[lang].trim()) {
                pendingAddSongFiles.srts[lang] = { name: `${stem}_${lang}.srt`, text: rec.srtMap[lang] };
            }
        }
    }
    if (Object.keys(pendingAddSongFiles.srts).length === 0 && typeof rec.srtText === 'string' && rec.srtText.trim()) {
        const stem = rec.title || 'subtitle';
        const fallbackLang = SUB_LANGS.includes(uiLanguage) ? uiLanguage : 'ja';
        pendingAddSongFiles.srts[fallbackLang] = { name: `${stem}_${fallbackLang}.srt`, text: rec.srtText };
    }
    updateAddSongFormUI();
    addSongModal.classList.add('show');
    if (addSongTitleInput && typeof addSongTitleInput.focus === 'function') {
        try { addSongTitleInput.focus({ preventScroll: true }); } catch {}
    }
}

function closeAddSongModal() {
    editSongOpenSeq++;
    if (typeof filePickerGuardCleanup === 'function') filePickerGuardCleanup();
    closeAddSongOsk('both');
    editingIdbSongId = null;
    editingExistingRec = null;
    pendingAddSongFiles.audio = null;
    pendingAddSongFiles.cover = null;
    pendingAddSongFiles.mv = null;
    pendingAddSongFiles.removeCover = false;
    pendingAddSongFiles.removeMv = false;
    pendingAddSongFiles.defaultBgFile = null;
    pendingAddSongFiles.removeDefaultBg = false;
    pendingAddSongFiles.srts = Object.create(null);
    if (addSongAudioInput) addSongAudioInput.value = '';
    if (addSongCoverInput) addSongCoverInput.value = '';
    if (addSongMvInput) addSongMvInput.value = '';
    if (addSongDefaultBgInput) addSongDefaultBgInput.value = '';
    if (addSongSrtInput) addSongSrtInput.value = '';
    const wasOpen = Boolean(addSongModal && addSongModal.classList.contains('show'));
    addSongModal?.classList.remove('drop-hover');
    addSongModal?.classList.remove('show');
    if (wasOpen) {
        const ret = _addSongReturnFocusEl;
        _addSongReturnFocusEl = null;
        if (ret && ret.isConnected && typeof ret.focus === 'function') {
            try { ret.focus({ preventScroll: true }); } catch {}
        }
    }
    setTimeout(() => { _dismissedAddSongOnEvent = null; }, 0);
}

function classifyDroppedFilesForSong(fileList) {
    const audios = [];
    const covers = [];
    const mvs = [];
    const srts = [];
    const unrecognized = [];
    for (const file of Array.from(fileList || [])) {
        const ext = getFileExtLower(file?.name || '');
        if (MV_EXTENSIONS.includes(ext)) mvs.push(file);
        else if (AUDIO_EXTENSIONS.includes(ext) || file?.type?.startsWith('audio/')) audios.push(file);
        else if (isAllowedRasterImageFile(file)) covers.push(file);
        else if (SUB_EXTENSIONS.includes(ext)) srts.push(file);
        else if (file) unrecognized.push(file);
    }
    return {
        audios,
        cover: covers[0] || null,
        covers,
        mv: mvs[0] || null,
        mvs,
        srts,
        srt: srts[0] || null,
        unrecognized
    };
}

function wireFileDropTarget(el, onDropFiles) {
    if (!el) return;
    el.addEventListener('dragover', (e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        el.classList.add('drop-hover');
    });
    el.addEventListener('dragleave', (e) => {
        if (!el.contains(e.relatedTarget)) el.classList.remove('drop-hover');
    });
    el.addEventListener('drop', (e) => {
        el.classList.remove('drop-hover');
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        onDropFiles(files);
    });
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('dragover', (e) => {
        if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
        if (e.dataTransfer?.types?.includes('Files') || (e.dataTransfer?.files && e.dataTransfer.files.length > 0)) {
            e.preventDefault();
        }
    });
    const clearAllDropHovers = () => {
        document.querySelectorAll('.drop-hover').forEach((el) => el.classList.remove('drop-hover'));
    };
    window.addEventListener('dragend', clearAllDropHovers);
    window.addEventListener('blur', clearAllDropHovers);
}

const LOCAL_BRIDGE_BASE = 'http://127.0.0.1:29170';
const LOCAL_BRIDGE_PROBE_COOLDOWN_MS = 15000;
let localBridgeToken = '';
let localBridgeConnected = false;
let localBridgeLastProbeAt = 0;

function loadLocalBridgeTokenFromFile() {
    return new Promise((resolve) => {
        if (typeof document === 'undefined' || window.location?.protocol !== 'file:') {
            return resolve('');
        }
        try { delete window.__SP_BRIDGE_TOKEN; } catch { window.__SP_BRIDGE_TOKEN = ''; }
        const s = document.createElement('script');
        s.src = `.sp_bridge_token.js?t=${Date.now()}`;
        s.async = true;
        const finish = () => {
            const tok = typeof window.__SP_BRIDGE_TOKEN === 'string' ? window.__SP_BRIDGE_TOKEN.trim() : '';
            try { delete window.__SP_BRIDGE_TOKEN; } catch { window.__SP_BRIDGE_TOKEN = ''; }
            try { s.remove(); } catch {}
            resolve(tok);
        };
        s.onload = finish;
        s.onerror = finish;
        (document.head || document.documentElement).appendChild(s);
    });
}

async function probeLocalServerBridge(force = false) {
    if (isHttpOrigin()) {
        localBridgeConnected = false;
        if (typeof document !== 'undefined' && document.body) {
            document.body.classList.remove('we-no-picker-mode', 'we-bridge-mode');
        }
        return true;
    }
    if (typeof document !== 'undefined' && document.body && !localBridgeConnected) {
        document.body.classList.add('we-no-picker-mode');
    }
    if (!force && !localBridgeConnected && localBridgeLastProbeAt && (Date.now() - localBridgeLastProbeAt) < LOCAL_BRIDGE_PROBE_COOLDOWN_MS) {
        return false;
    }
    try {
        const candidateToken = await loadLocalBridgeTokenFromFile();
        if (candidateToken) {
            const res = await fetch(`${LOCAL_BRIDGE_BASE}/api/local/bridge-hello`, {
                method: 'GET',
                cache: 'no-store',
                headers: {
                    'X-SongPlayer-Request': '1',
                    'X-SongPlayer-Token': candidateToken
                }
            });
            if (res.ok) {
                const data = await res.json();
                if (data && data.ok) {
                    localBridgeToken = candidateToken;
                    localBridgeConnected = true;
                    localBridgeLastProbeAt = 0;
                    if (typeof document !== 'undefined' && document.body) {
                        document.body.classList.remove('we-no-picker-mode');
                        document.body.classList.add('we-bridge-mode');
                    }
                    return true;
                }
            }
        }
    } catch {}
    localBridgeToken = '';
    localBridgeConnected = false;
    localBridgeLastProbeAt = Date.now();
    if (typeof document !== 'undefined' && document.body) {
        document.body.classList.add('we-no-picker-mode');
        document.body.classList.remove('we-bridge-mode');
    }
    return false;
}

const LOCAL_PICK_KIND_MAP = Object.freeze({
    'bg-file-input': { kind: 'bg', multiple: true },
    'import-custom-file-input': { kind: 'backup', multiple: false },
    'add-song-audio-input': { kind: 'audio', multiple: false },
    'add-song-cover-input': { kind: 'cover', multiple: false },
    'add-song-mv-input': { kind: 'mv', multiple: false },
    'add-song-default-bg-input': { kind: 'cover', multiple: false },
    'add-song-srt-input': { kind: 'subtitle', multiple: true }
});
let isLocalServerPickerBusy = false;

async function applyPickedInputFiles(inputEl, rawFiles) {
    const files = Array.from(rawFiles || []).filter(Boolean);
    if (!inputEl || files.length === 0) return;
    switch (inputEl.id) {
        case 'bg-file-input':
            await addIdbCustomBgFiles(files);
            break;
        case 'import-custom-file-input':
            if (typeof handlePickedBackupFile === 'function') {
                await handlePickedBackupFile(files[0]);
            }
            break;
        case 'add-song-audio-input': {
            const file = files[0];
            setAddSongSrtError('');
            const check = validatePickedMediaFile(file, 'audio');
            if (!check.ok) {
                setAddSongSrtError(check.error);
                updateAddSongFormUI();
                return;
            }
            pendingAddSongFiles.audio = file;
            if (addSongTitleInput && !addSongTitleInput.value.trim()) {
                addSongTitleInput.value = stripFileExt(file.name).slice(0, 80);
            }
            updateAddSongFormUI();
            break;
        }
        case 'add-song-cover-input': {
            const file = files[0];
            setAddSongSrtError('');
            const check = validatePickedMediaFile(file, 'cover');
            if (!check.ok) {
                setAddSongSrtError(check.error);
                updateAddSongFormUI();
                return;
            }
            pendingAddSongFiles.cover = file;
            pendingAddSongFiles.removeCover = false;
            updateAddSongFormUI();
            break;
        }
        case 'add-song-mv-input': {
            const file = files[0];
            setAddSongSrtError('');
            const check = validatePickedMediaFile(file, 'mv');
            if (!check.ok) {
                setAddSongSrtError(check.error);
                updateAddSongFormUI();
                return;
            }
            pendingAddSongFiles.mv = file;
            pendingAddSongFiles.removeMv = false;
            if (!pendingAddSongFiles.audio && addSongTitleInput && !addSongTitleInput.value.trim()) {
                addSongTitleInput.value = stripFileExt(file.name).slice(0, 80);
            }
            updateAddSongFormUI();
            break;
        }
        case 'add-song-default-bg-input': {
            const file = files[0];
            setAddSongSrtError('');
            const check = validatePickedMediaFile(file, 'cover');
            if (!check.ok) {
                setAddSongSrtError(check.error);
                return;
            }
            pendingAddSongFiles.defaultBgFile = file;
            pendingAddSongFiles.removeDefaultBg = false;
            updateAddSongFormUI();
            break;
        }
        case 'add-song-srt-input':
            await attachPendingSrtFiles(files);
            break;
        default:
            break;
    }
}

async function tryOpenLocalServerFilePicker(inputEl) {
    if (!inputEl?.id || isLocalServerPickerBusy) return false;
    const spec = LOCAL_PICK_KIND_MAP[inputEl.id];
    if (!spec) return false;
    const useHttpLocal = isHttpOrigin() && localDiskApiAvailable;
    const useBridge = !isHttpOrigin() && (localBridgeConnected || await probeLocalServerBridge(true));
    if (!useHttpLocal && !useBridge) return false;
    const base = useBridge ? LOCAL_BRIDGE_BASE : '';
    const getHeaders = () => (useBridge
        ? { 'X-SongPlayer-Request': '1', ...(localBridgeToken ? { 'X-SongPlayer-Token': localBridgeToken } : {}) }
        : apiFetchHeaders());
    isLocalServerPickerBusy = true;
    try {
        if (useHttpLocal && !localDiskApiToken) await refreshLocalDiskApiToken();
        const url = `${base}/api/local/pick-file?kind=${encodeURIComponent(spec.kind)}&multiple=${spec.multiple ? '1' : '0'}`;
        let res = await fetch(url, { method: 'POST', headers: getHeaders() });
        if (res.status === 403) {
            if (useBridge) {
                if (await probeLocalServerBridge(true)) {
                    res = await fetch(url, { method: 'POST', headers: getHeaders() });
                }
            } else {
                const prevTok = localDiskApiToken;
                const freshTok = await refreshLocalDiskApiToken();
                if (freshTok && freshTok !== prevTok) {
                    res = await fetch(url, { method: 'POST', headers: getHeaders() });
                }
            }
        }
        if (res.status === 409 || res.status === 429) return true;
        if (!res.ok) return false;
        const data = await res.json();
        if (!data || !data.ok) return false;
        if (data.cancelled || !Array.isArray(data.files) || data.files.length === 0) return true;
        const pickedFiles = [];
        for (const item of data.files) {
            if (!item?.token || !item?.name) continue;
            if (spec.kind === 'backup' && Number.isInteger(item.size) && item.size > 0) {
                const tok = item.token;
                const totalSize = item.size;
                const mime = item.mime || 'application/octet-stream';
                let released = false;
                pickedFiles.push({
                    isRemoteBackupFile: true,
                    name: item.name,
                    size: totalSize,
                    type: mime,
                    slice(start, end, contentType = '') {
                        const s = Math.max(0, Math.floor(Number(start) || 0));
                        const e = Math.min(totalSize, Math.floor(end === undefined ? totalSize : Number(end)));
                        const sliceSize = Math.max(0, e - s);
                        const sliceMime = typeof contentType === 'string' ? contentType : '';
                        return {
                            size: sliceSize,
                            async arrayBuffer() {
                                if (e <= s) return new ArrayBuffer(0);
                                const r = await fetch(`${base}/api/local/picked?token=${encodeURIComponent(tok)}&start=${s}&end=${e}`, {
                                    headers: getHeaders()
                                });
                                if (!r.ok) throw new Error(`Backup slice HTTP ${r.status}`);
                                return r.arrayBuffer();
                            },
                            async blob() {
                                if (e <= s) return new Blob([], { type: sliceMime });
                                const CHUNK_BYTES = 16 * 1024 * 1024;
                                if (sliceSize <= CHUNK_BYTES) {
                                    const r = await fetch(`${base}/api/local/picked?token=${encodeURIComponent(tok)}&start=${s}&end=${e}`, {
                                        headers: getHeaders()
                                    });
                                    if (!r.ok) throw new Error(`Backup slice HTTP ${r.status}`);
                                    return r.blob();
                                }
                                const parts = [];
                                for (let pos = s; pos < e; pos += CHUNK_BYTES) {
                                    const chunkEnd = Math.min(e, pos + CHUNK_BYTES);
                                    const r = await fetch(`${base}/api/local/picked?token=${encodeURIComponent(tok)}&start=${pos}&end=${chunkEnd}`, {
                                        headers: getHeaders()
                                    });
                                    if (!r.ok) throw new Error(`Backup slice HTTP ${r.status}`);
                                    parts.push(await r.blob());
                                }
                                return new Blob(parts, { type: sliceMime });
                            }
                        };
                    },
                    async release() {
                        if (released) return;
                        released = true;
                        try {
                            await fetch(`${base}/api/local/picked/release?token=${encodeURIComponent(tok)}`, {
                                method: 'POST',
                                headers: getHeaders()
                            });
                        } catch {}
                    }
                });
                continue;
            }
            const fRes = await fetch(`${base}/api/local/picked?token=${encodeURIComponent(item.token)}`, {
                headers: getHeaders()
            });
            if (!fRes.ok) continue;
            const blob = await fRes.blob();
            pickedFiles.push(new File([blob], item.name, { type: item.mime || blob.type || 'application/octet-stream' }));
        }
        if (pickedFiles.length > 0) {
            await applyPickedInputFiles(inputEl, pickedFiles);
        }
        return true;
    } catch {
        return false;
    } finally {
        isLocalServerPickerBusy = false;
    }
}

async function trySaveBackupViaLocalServer(bundleSource, fileName) {
    const isBlob = bundleSource instanceof Blob;
    const isPartList = Array.isArray(bundleSource) && bundleSource.length > 0;
    if ((!isBlob && !isPartList) || isLocalServerPickerBusy) {
        return { handled: false, saved: false, cancelled: false };
    }
    const useHttpLocal = isHttpOrigin() && localDiskApiAvailable;
    const useBridge = !isHttpOrigin() && (localBridgeConnected || await probeLocalServerBridge(true));
    if (!useHttpLocal && !useBridge) {
        return { handled: false, saved: false, cancelled: false };
    }
    const base = useBridge ? LOCAL_BRIDGE_BASE : '';
    const getHeaders = (contentType = null) => ({
        ...(contentType ? { 'Content-Type': contentType } : {}),
        ...(useBridge
            ? { 'X-SongPlayer-Request': '1', ...(localBridgeToken ? { 'X-SongPlayer-Token': localBridgeToken } : {}) }
            : apiFetchHeaders())
    });
    const fetchWithAuthRetry = async (url, initFactory) => {
        let res = await fetch(url, initFactory());
        if (res.status === 403) {
            if (useBridge) {
                if (await probeLocalServerBridge(true)) {
                    res = await fetch(url, initFactory());
                }
            } else {
                const prevTok = localDiskApiToken;
                const freshTok = await refreshLocalDiskApiToken();
                if (freshTok && freshTok !== prevTok) {
                    res = await fetch(url, initFactory());
                }
            }
        }
        return res;
    };
    const CHUNK_BYTES = 16 * 1024 * 1024;
    isLocalServerPickerBusy = true;
    let sessionId = '';
    try {
        if (useHttpLocal && !localDiskApiToken) await refreshLocalDiskApiToken();
        const beginUrl = `${base}/api/local/save-backup/begin?name=${encodeURIComponent(fileName || 'songplayer-custom-backup.spbackup')}`;
        const beginRes = await fetchWithAuthRetry(beginUrl, () => ({ method: 'POST', headers: getHeaders() }));
        if (beginRes.status === 409 || beginRes.status === 429) {
            return { handled: true, saved: false, cancelled: true };
        }
        if (!beginRes.ok) {
            return { handled: false, saved: false, cancelled: false };
        }
        const beginData = await beginRes.json();
        if (!beginData || !beginData.ok) {
            return { handled: false, saved: false, cancelled: false };
        }
        if (beginData.cancelled) {
            return { handled: true, saved: false, cancelled: true };
        }
        sessionId = String(beginData.sessionId || '');
        if (!sessionId) return { handled: false, saved: false, cancelled: false };

        const chunkUrl = `${base}/api/local/save-backup/chunk?id=${encodeURIComponent(sessionId)}`;
        const sendChunk = async (sliceBody) => {
            const cRes = await fetchWithAuthRetry(chunkUrl, () => ({
                method: 'POST',
                headers: getHeaders('application/octet-stream'),
                body: sliceBody
            }));
            if (!cRes.ok) throw new Error(`save_chunk_http_${cRes.status}`);
        };
        const streamBlob = async (blob) => {
            for (let off = 0; off < blob.size; off += CHUNK_BYTES) {
                await sendChunk(blob.slice(off, Math.min(blob.size, off + CHUNK_BYTES)));
            }
        };

        if (isBlob) {
            await streamBlob(bundleSource);
        } else {
            for (const part of bundleSource) {
                if (!part) continue;
                if (part instanceof Uint8Array) {
                    for (let off = 0; off < part.byteLength; off += CHUNK_BYTES) {
                        await sendChunk(part.subarray(off, Math.min(part.byteLength, off + CHUNK_BYTES)));
                    }
                } else if (part instanceof Blob) {
                    await streamBlob(part);
                } else if (typeof part.fetchUrl === 'string' && part.fetchUrl) {
                    const blob = await fetchLocalCustomBlob(part.fetchUrl);
                    if (!blob || blob.size !== part.size) throw new Error('export_source_size_mismatch');
                    await streamBlob(blob);
                }
            }
        }

        const finishUrl = `${base}/api/local/save-backup/finish?id=${encodeURIComponent(sessionId)}`;
        const finRes = await fetchWithAuthRetry(finishUrl, () => ({ method: 'POST', headers: getHeaders() }));
        if (!finRes.ok) throw new Error(`save_finish_http_${finRes.status}`);
        const finData = await finRes.json();
        sessionId = '';
        if (!finData || !finData.ok) return { handled: false, saved: false, cancelled: false };
        return {
            handled: true,
            saved: true,
            cancelled: false,
            filename: typeof finData.filename === 'string' ? finData.filename : '',
            path: typeof finData.path === 'string' ? finData.path : ''
        };
    } catch {
        if (sessionId) {
            try {
                await fetch(`${base}/api/local/save-backup/abort?id=${encodeURIComponent(sessionId)}`, {
                    method: 'POST',
                    headers: getHeaders()
                });
            } catch {}
        }
        return { handled: false, saved: false, cancelled: false };
    } finally {
        isLocalServerPickerBusy = false;
    }
}

let filePickerGuardCleanup = null;
function watchFilePickerBlocked(inputEl, anchorEl, timeoutMs = 750) {
    if (typeof filePickerGuardCleanup === 'function') {
        filePickerGuardCleanup();
    }
    const hadFocusAtClick = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let settled = false;
    let blurred = false;
    const triggerBlockedNotice = async () => {
        cleanup();
        if (await tryOpenLocalServerFilePicker(inputEl)) {
            return;
        }
        const proto = window.location?.protocol || '';
        const isHttp = proto === 'http:' || proto === 'https:';
        const msg = isHttp
            ? t('filePickerBlockedLocal', 'Wallpaper Engine blocks file picker popups. Open this URL in Chrome/Edge to upload, or drag & drop files in Play in Window.')
            : t('filePickerBlockedWe', 'Wallpaper Engine blocks file picker popups on desktop. Use Play in Window (drag & drop), Local Mode in a browser, or WE Custom Folder settings.');
        if (anchorEl && addSongModal?.classList.contains('show') && addSongModal.contains(anchorEl)) {
            setAddSongSrtError(msg);
        }
        showUploadToast(msg, anchorEl || null, 5500);
    };
    const onBlur = () => {
        blurred = true;
        cleanup();
    };
    const onVis = () => {
        if (document.hidden) {
            blurred = true;
            cleanup();
        }
    };
    const onChange = () => {
        cleanup();
    };
    const onCancel = () => {
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
        if (!blurred && elapsed < 250) {
            triggerBlockedNotice();
        } else {
            cleanup();
        }
    };
    const timer = setTimeout(() => {
        if (settled) return;
        const stillFocused = typeof document.hasFocus === 'function' ? document.hasFocus() : false;
        const lostFocus = blurred || (hadFocusAtClick && !stillFocused);
        if (lostFocus) {
            cleanup();
            return;
        }
        triggerBlockedNotice();
    }, timeoutMs);
    function cleanup() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('blur', onBlur);
        document.removeEventListener('visibilitychange', onVis);
        inputEl?.removeEventListener('change', onChange);
        inputEl?.removeEventListener('cancel', onCancel);
        if (filePickerGuardCleanup === cleanup) filePickerGuardCleanup = null;
    }
    filePickerGuardCleanup = cleanup;
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    inputEl?.addEventListener('change', onChange);
    inputEl?.addEventListener('cancel', onCancel);
}

addSongModal?.querySelectorAll('label.add-song-pick-btn[for]').forEach((lbl) => {
    lbl.addEventListener('click', (e) => {
        if (e.isTrusted === false) return;
        const targetId = lbl.getAttribute('for');
        const inp = targetId ? document.getElementById(targetId) : null;
        if (inp) watchFilePickerBlocked(inp, lbl);
    });
});

bgAddBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.isTrusted !== false) watchFilePickerBlocked(bgFileInput, bgAddBtn);
    bgFileInput?.click();
});
bgFileInput?.addEventListener('change', async () => {
    if (bgFileInput.files && bgFileInput.files.length > 0) {
        await addIdbCustomBgFiles(bgFileInput.files);
        bgFileInput.value = '';
    }
});
wireFileDropTarget(bgGridWrapper, (files) => {
    addIdbCustomBgFiles(files);
});

plAddSongBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openAddSongModal();
});
closeAddSongBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeAddSongModal();
});
addSongCancelBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeAddSongModal();
});
addSongModal?.addEventListener('click', (e) => { e.stopPropagation(); });
document.addEventListener('click', (e) => {
    if (
        addSongModal?.classList.contains('show') &&
        !addSongModal.contains(e.target) &&
        !plAddSongBtn?.contains(e.target) &&
        !e.target.closest('.pl-edit-btn')
    ) {
        e.preventDefault();
        e.stopPropagation();
        _dismissedAddSongOnEvent = e;
        closeAddSongModal();
    }
}, true);
[addSongTitleInput, addSongArtistInput].forEach((inp) => {
    if (!inp) return;
    inp.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        inp.focus();
    });
    inp.addEventListener('keydown', (e) => {
        if ((e.key === 'Escape' || e.key === 'Tab') && !e.isComposing && e.keyCode !== 229) return;
        e.stopPropagation();
    });
    ['keypress', 'keyup'].forEach((evtName) => {
        inp.addEventListener(evtName, (e) => {
            e.stopPropagation();
        });
    });
});
addSongTitleInput?.addEventListener('input', () => {
    updateAddSongFormUI();
});
function validatePickedMediaFile(file, kind) {
    if (!file || !(file instanceof Blob)) return { ok: false, error: t('errInvalidFile', 'Invalid file.') };
    const fileName = file.name || 'file';
    if (file.size === 0) {
        return { ok: false, error: t('errEmptyFile', '"$1" is empty (0 bytes).').replace('$1', () => fileName) };
    }
    const ext = getFileExtLower(fileName);
    if (kind === 'audio') {
        if (!AUDIO_EXTENSIONS.includes(ext) && !(file.type && file.type.startsWith('audio/'))) {
            return { ok: false, error: t('errUnsupportedAudio', '"$1" is not a supported audio format.').replace('$1', () => fileName) };
        }
        if (file.size > MAX_AUDIO_BYTES) {
            const maxMb = String(Math.round(MAX_AUDIO_BYTES / (1024 * 1024)));
            return { ok: false, error: t('errAudioTooLarge', '"$1" exceeds max audio size ($2 MB).').replace('$1', () => fileName).replace('$2', () => maxMb) };
        }
    } else if (kind === 'cover') {
        if (!isAllowedRasterImageFile(file)) {
            return { ok: false, error: t('errUnsupportedImage', '"$1" is not a supported image format.').replace('$1', () => fileName) };
        }
        if (file.size > MAX_IMAGE_BYTES) {
            const maxMb = String(Math.round(MAX_IMAGE_BYTES / (1024 * 1024)));
            return { ok: false, error: t('errImageTooLarge', '"$1" exceeds max image size ($2 MB).').replace('$1', () => fileName).replace('$2', () => maxMb) };
        }
    } else if (kind === 'mv') {
        if (!MV_EXTENSIONS.includes(ext)) {
            return { ok: false, error: t('errUnsupportedVideo', '"$1" is not a supported video format (.webm).').replace('$1', () => fileName) };
        }
        const maxMv = getEffectiveMaxMvBytes();
        if (file.size > maxMv) {
            const maxMb = String(Math.round(maxMv / (1024 * 1024)));
            return { ok: false, error: t('errVideoTooLarge', '"$1" exceeds max MV video size ($2 MB).').replace('$1', () => fileName).replace('$2', () => maxMb) };
        }
    }
    return { ok: true };
}

addSongAudioClearBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    pendingAddSongFiles.audio = null;
    if (addSongAudioInput) addSongAudioInput.value = '';
    setAddSongSrtError('');
    updateAddSongFormUI();
});
addSongCoverClearBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (pendingAddSongFiles.cover) {
        pendingAddSongFiles.cover = null;
    } else if (editingIdbSongId && (editingExistingRec?.coverBlob || editingExistingRec?.coverImage)) {
        pendingAddSongFiles.removeCover = true;
    }
    if (addSongCoverInput) addSongCoverInput.value = '';
    setAddSongSrtError('');
    updateAddSongFormUI();
});
addSongMvClearBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (pendingAddSongFiles.mv) {
        pendingAddSongFiles.mv = null;
    } else if (editingIdbSongId && (editingExistingRec?.mvBlob || editingExistingRec?.mv)) {
        pendingAddSongFiles.removeMv = true;
    }
    if (addSongMvInput) addSongMvInput.value = '';
    setAddSongSrtError('');
    updateAddSongFormUI();
});
addSongAudioInput?.addEventListener('change', () => {
    const file = addSongAudioInput.files?.[0] || null;
    if (!file) return;
    setAddSongSrtError('');
    const check = validatePickedMediaFile(file, 'audio');
    if (!check.ok) {
        setAddSongSrtError(check.error);
        addSongAudioInput.value = '';
        updateAddSongFormUI();
        return;
    }
    pendingAddSongFiles.audio = file;
    addSongAudioInput.value = '';
    if (pendingAddSongFiles.audio && addSongTitleInput && !addSongTitleInput.value.trim()) {
        addSongTitleInput.value = stripFileExt(pendingAddSongFiles.audio.name).slice(0, 80);
    }
    updateAddSongFormUI();
});
addSongCoverInput?.addEventListener('change', () => {
    const file = addSongCoverInput.files?.[0] || null;
    if (!file) return;
    setAddSongSrtError('');
    const check = validatePickedMediaFile(file, 'cover');
    if (!check.ok) {
        setAddSongSrtError(check.error);
        addSongCoverInput.value = '';
        updateAddSongFormUI();
        return;
    }
    pendingAddSongFiles.cover = file;
    pendingAddSongFiles.removeCover = false;
    addSongCoverInput.value = '';
    updateAddSongFormUI();
});
addSongMvInput?.addEventListener('change', () => {
    const file = addSongMvInput.files?.[0] || null;
    if (!file) return;
    setAddSongSrtError('');
    const check = validatePickedMediaFile(file, 'mv');
    if (!check.ok) {
        setAddSongSrtError(check.error);
        addSongMvInput.value = '';
        updateAddSongFormUI();
        return;
    }
    pendingAddSongFiles.mv = file;
    pendingAddSongFiles.removeMv = false;
    addSongMvInput.value = '';
    if (!pendingAddSongFiles.audio && addSongTitleInput && !addSongTitleInput.value.trim()) {
        addSongTitleInput.value = stripFileExt(file.name).slice(0, 80);
    }
    updateAddSongFormUI();
});
async function attachPendingSrtFiles(fileList) {
    const openSeq = editSongOpenSeq;
    setAddSongSrtError('');
    for (const file of Array.from(fileList || [])) {
        const res = await validateAndReadSrtFile(file);
        if (openSeq !== editSongOpenSeq) return;
        if (!res.ok) {
            setAddSongSrtError(res.error);
            continue;
        }
        const detected = detectSrtLangFromFilename(file.name);
        if (!detected) {
            setAddSongSrtError(
                t('errSrtMissingLang', '"$1" must include a language suffix (_ja, _romaji, _en, _ko, _zh, _id).')
                    .replace('$1', () => file.name || 'file')
            );
            continue;
        }
        if (!pendingAddSongFiles.srts[detected] && Object.keys(pendingAddSongFiles.srts).length >= SUB_LANGS.length) {
            setAddSongSrtError(t('errSrtMaxFiles', 'Maximum 6 subtitles (1 per language) allowed per song.'));
            continue;
        }
        pendingAddSongFiles.srts[detected] = { name: file.name, text: res.text };
    }
    if (openSeq === editSongOpenSeq) updateAddSongFormUI();
}
addSongSrtInput?.addEventListener('change', async () => {
    if (addSongSrtInput.files && addSongSrtInput.files.length > 0) {
        await attachPendingSrtFiles(addSongSrtInput.files);
        addSongSrtInput.value = '';
    }
});
addSongDefaultBgInput?.addEventListener('change', () => {
    const file = addSongDefaultBgInput.files?.[0] || null;
    if (!file) return;
    setAddSongSrtError('');
    const check = validatePickedMediaFile(file, 'cover');
    if (!check.ok) {
        setAddSongSrtError(check.error);
        addSongDefaultBgInput.value = '';
        return;
    }
    pendingAddSongFiles.defaultBgFile = file;
    pendingAddSongFiles.removeDefaultBg = false;
    addSongDefaultBgInput.value = '';
    updateAddSongFormUI();
});
addSongDefaultBgClearBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (pendingAddSongFiles.defaultBgFile) {
        pendingAddSongFiles.defaultBgFile = null;
    } else if (editingIdbSongId && editingExistingRec?.defaultBgKey) {
        pendingAddSongFiles.removeDefaultBg = true;
    }
    if (addSongDefaultBgInput) addSongDefaultBgInput.value = '';
    setAddSongSrtError('');
    updateAddSongFormUI();
});
addSongSaveBtn?.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (isSavingCustomSong) return;
    const isEdit = Boolean(editingIdbSongId && editingExistingRec);
    const snapEditId = editingIdbSongId;
    const snapEditRec = editingExistingRec;
    const snapTitle = addSongTitleInput?.value || '';
    const snapArtist = addSongArtistInput?.value || '';
    const snapFiles = {
        audio: pendingAddSongFiles.audio,
        cover: pendingAddSongFiles.cover,
        mv: pendingAddSongFiles.mv,
        removeCover: pendingAddSongFiles.removeCover,
        removeMv: pendingAddSongFiles.removeMv,
        defaultBgFile: pendingAddSongFiles.defaultBgFile,
        removeDefaultBg: pendingAddSongFiles.removeDefaultBg,
        srts: { ...pendingAddSongFiles.srts }
    };
    if ((!snapFiles.audio && !snapFiles.mv && !isEdit) || !snapTitle.trim()) return;
    isSavingCustomSong = true;
    addSongSaveBtn.disabled = true;
    const saveSeq = editSongOpenSeq;
    let newlyAddedBgObj = null;
    let restoredBgFromBinKey = '';
    const rollbackRestoredBg = () => {
        if (!restoredBgFromBinKey) return;
        deletedBgUrls.add(restoredBgFromBinKey);
        rebuildAvailableBackgrounds();
        renderBgGrid();
        updateRestoreButtonsUI();
        saveState();
        restoredBgFromBinKey = '';
    };
    try {
        let saveErr = '';
        let resolvedDefaultBgKey = '';
        if (snapFiles.defaultBgFile) {
            const bgCheck = validatePickedMediaFile(snapFiles.defaultBgFile, 'cover');
            if (!bgCheck.ok) {
                if (saveSeq === editSongOpenSeq) setAddSongSrtError(bgCheck.error);
                else showUploadToast(bgCheck.error, plAddSongBtn || playlistWidget);
                return;
            }
            const bgRes = await resolveOrAddDefaultBgFile(snapFiles.defaultBgFile, { withMeta: true });
            if (!bgRes.key) {
                const bgErr = t('errUnsupportedImage', '"$1" is not a supported image format.').replace('$1', () => snapFiles.defaultBgFile.name || 'image');
                if (saveSeq === editSongOpenSeq) setAddSongSrtError(bgErr);
                else showUploadToast(bgErr, plAddSongBtn || playlistWidget);
                return;
            }
            resolvedDefaultBgKey = bgRes.key;
            if (bgRes.newlyAdded) newlyAddedBgObj = bgRes.addedObj;
            if (bgRes.restoredFromBinKey) restoredBgFromBinKey = bgRes.restoredFromBinKey;
        } else if (isEdit && !snapFiles.removeDefaultBg && typeof snapEditRec?.defaultBgKey === 'string') {
            resolvedDefaultBgKey = snapEditRec.defaultBgKey;
        }
        const payload = {
            audioFile: snapFiles.audio,
            coverFile: snapFiles.cover,
            mvFile: snapFiles.mv,
            removeCover: snapFiles.removeCover,
            removeMv: snapFiles.removeMv,
            defaultBgKey: resolvedDefaultBgKey,
            removeDefaultBg: snapFiles.removeDefaultBg,
            srtFilesMap: snapFiles.srts,
            title: snapTitle,
            artist: snapArtist,
            onError: (msg) => { saveErr = msg; }
        };
        const saved = isEdit
            ? (snapEditRec?.isBuiltinEdit
                ? await updateBuiltinSong(snapEditId, payload)
                : (snapEditRec?.isDiskCustom
                    ? await updateDiskCustomSong(snapEditId, payload)
                    : await updateIdbCustomSong(snapEditId, payload)))
            : await addIdbCustomSong(payload);
        if (!saved) {
            if (newlyAddedBgObj) {
                if (newlyAddedBgObj.isDiskCustom) await purgeDiskBgResources(newlyAddedBgObj);
                else if (newlyAddedBgObj.isIdbCustom) await purgeIdbBgResources(newlyAddedBgObj);
            }
            rollbackRestoredBg();
            const errMsg = saveErr || t('errSaveSongFailed', 'Failed to save song (check file format, size limit, or max custom song count).');
            if (saveSeq === editSongOpenSeq) setAddSongSrtError(errMsg);
            else showUploadToast(errMsg, plAddSongBtn || playlistWidget);
            return;
        }
        if (saved.defaultBgKey !== resolvedDefaultBgKey) {
            if (newlyAddedBgObj) {
                if (newlyAddedBgObj.isDiskCustom) await purgeDiskBgResources(newlyAddedBgObj);
                else if (newlyAddedBgObj.isIdbCustom) await purgeIdbBgResources(newlyAddedBgObj);
            }
            rollbackRestoredBg();
        }
        if (saveSeq === editSongOpenSeq) closeAddSongModal();
    } finally {
        isSavingCustomSong = false;
        updateAddSongFormUI();
    }
});

wireFileDropTarget(addSongModal, async (files) => {
    if (isSavingCustomSong) return;
    setAddSongSrtError('');
    const fileArr = Array.from(files || []);
    const { audios, cover, mv, mvs, srts, unrecognized } = classifyDroppedFilesForSong(fileArr);
    const errors = [];
    if (audios.length > 1 || mvs.length > 1) {
        errors.push(t('errSingleSongModalOnly', 'Drop one song at a time here, or drop multiple songs onto the playlist.'));
    }
    if (audios[0]) {
        const audioCheck = validatePickedMediaFile(audios[0], 'audio');
        if (audioCheck.ok) {
            pendingAddSongFiles.audio = audios[0];
            if (addSongTitleInput && !addSongTitleInput.value.trim()) {
                addSongTitleInput.value = stripFileExt(audios[0].name).slice(0, 80);
            }
        } else {
            errors.push(audioCheck.error);
        }
    }
    if (cover) {
        const coverCheck = validatePickedMediaFile(cover, 'cover');
        if (coverCheck.ok) {
            pendingAddSongFiles.cover = cover;
            pendingAddSongFiles.removeCover = false;
        } else {
            errors.push(coverCheck.error);
        }
    }
    if (mv) {
        const mvCheck = validatePickedMediaFile(mv, 'mv');
        if (mvCheck.ok) {
            pendingAddSongFiles.mv = mv;
            pendingAddSongFiles.removeMv = false;
            if (!audios[0] && !pendingAddSongFiles.audio && addSongTitleInput && !addSongTitleInput.value.trim()) {
                addSongTitleInput.value = stripFileExt(mv.name).slice(0, 80);
            }
        } else {
            errors.push(mvCheck.error);
        }
    }
    if (srts.length > 0) await attachPendingSrtFiles(srts);
    if (unrecognized.length > 0 && errors.length === 0) {
        const f0 = unrecognized[0];
        const f0Ext = getFileExtLower(f0.name || '');
        const isVideoLike = Boolean(f0.type?.startsWith('video/')) || ['mp4', 'mkv', 'mov', 'avi', 'm4v', 'flv', 'wmv'].includes(f0Ext);
        const fallbackCheck = validatePickedMediaFile(f0, isVideoLike ? 'mv' : 'audio');
        if (!fallbackCheck.ok) errors.push(fallbackCheck.error);
    }
    if (errors.length > 0) {
        setAddSongSrtError(errors[0]);
    }
    updateAddSongFormUI();
});

wireFileDropTarget(playlistWidget, async (files) => {
    const fileArr = Array.from(files || []);
    const { audios, covers, mvs, srts, unrecognized } = classifyDroppedFilesForSong(fileArr);
    let lastErr = '';
    if (unrecognized.length > 0) {
        const f0 = unrecognized[0];
        const f0Ext = getFileExtLower(f0.name || '');
        const isVideoLike = Boolean(f0.type?.startsWith('video/')) || ['mp4', 'mkv', 'mov', 'avi', 'm4v', 'flv', 'wmv'].includes(f0Ext);
        const chk = validatePickedMediaFile(f0, isVideoLike ? 'mv' : 'audio');
        if (!chk.ok) lastErr = chk.error;
    }
    const coversByStem = new Map();
    for (const c of covers) {
        const key = stripFileExt(c.name || '').toLowerCase();
        if (key && !coversByStem.has(key)) coversByStem.set(key, c);
    }
    const mvsByStem = new Map();
    for (const m of mvs) {
        const key = stripFileExt(m.name || '').toLowerCase();
        if (key && !mvsByStem.has(key)) mvsByStem.set(key, m);
    }
    const srtsByStem = new Map();
    for (const sf of srts) {
        const res = await validateAndReadSrtFile(sf);
        if (!res.ok) {
            if (!lastErr) lastErr = res.error;
            continue;
        }
        const parsed = parseWeSrtStemAndLang(stripFileExt(sf.name || ''));
        if (!parsed.lang) {
            if (!lastErr) {
                lastErr = t('errSrtMissingLang', '"$1" must include a language suffix (_ja, _romaji, _en, _ko, _zh, _id).').replace('$1', () => sf.name || 'file');
            }
            continue;
        }
        const stemKey = parsed.baseStem.toLowerCase();
        if (!srtsByStem.has(stemKey)) srtsByStem.set(stemKey, {});
        const map = srtsByStem.get(stemKey);
        if (!map[parsed.lang] && Object.keys(map).length < SUB_LANGS.length) {
            map[parsed.lang] = { name: sf.name, text: res.text };
        }
    }
    const allSrtsFlat = {};
    for (const map of srtsByStem.values()) {
        for (const [lang, val] of Object.entries(map)) {
            if (!allSrtsFlat[lang] && Object.keys(allSrtsFlat).length < SUB_LANGS.length) {
                allSrtsFlat[lang] = val;
            }
        }
    }
    if (audios.length === 0) {
        const singleMv = mvs.length === 1;
        for (let i = 0; i < mvs.length; i++) {
            const stemKey = stripFileExt(mvs[i].name || '').toLowerCase();
            const matchedCover = coversByStem.get(stemKey) || (singleMv && covers.length === 1 ? covers[0] : null);
            const matchedSrts = srtsByStem.get(stemKey) || (singleMv ? allSrtsFlat : null);
            await addIdbCustomSong({
                mvFile: mvs[i],
                coverFile: matchedCover,
                srtFilesMap: matchedSrts,
                onError: (msg) => { if (!lastErr) lastErr = msg; }
            });
        }
        if (lastErr) showUploadToast(lastErr, plAddSongBtn || playlistWidget);
        return;
    }
    const singleAudio = audios.length === 1;
    const usedMvs = new Set();
    const matchedMvsForAudios = audios.map((a) => {
        const stemKey = stripFileExt(a.name || '').toLowerCase();
        const m = mvsByStem.get(stemKey) || (singleAudio && mvs.length === 1 ? mvs[0] : null);
        if (m) usedMvs.add(m);
        return m;
    });
    const unpairedMvs = mvs.filter((m) => !usedMvs.has(m));
    const singleSongBatch = (audios.length === 1 && unpairedMvs.length === 0);
    for (let i = 0; i < audios.length; i++) {
        const stemKey = stripFileExt(audios[i].name || '').toLowerCase();
        const matchedCover = coversByStem.get(stemKey) || (singleSongBatch && covers.length === 1 ? covers[0] : null);
        const matchedMv = matchedMvsForAudios[i];
        const matchedSrts = srtsByStem.get(stemKey) || (singleSongBatch ? allSrtsFlat : null);
        await addIdbCustomSong({
            audioFile: audios[i],
            coverFile: matchedCover,
            mvFile: matchedMv,
            srtFilesMap: matchedSrts,
            onError: (msg) => { if (!lastErr) lastErr = msg; }
        });
    }
    for (let i = 0; i < unpairedMvs.length; i++) {
        const stemKey = stripFileExt(unpairedMvs[i].name || '').toLowerCase();
        const matchedCover = coversByStem.get(stemKey) || null;
        const matchedSrts = srtsByStem.get(stemKey) || null;
        await addIdbCustomSong({
            mvFile: unpairedMvs[i],
            coverFile: matchedCover,
            srtFilesMap: matchedSrts,
            onError: (msg) => { if (!lastErr) lastErr = msg; }
        });
    }
    if (lastErr) showUploadToast(lastErr, plAddSongBtn || playlistWidget);
});

/* ==========================================================================
   Local Browser Keyboard Hotkeys & MediaSession (for standalone browser use)
   ========================================================================== */
function seekBySeconds(deltaSec) {
    const stableDur = getStableDurationSec();
    if (!audio || stableDur <= 0) return;
    const maxTarget = stableDur * 0.995;
    const nextSec = Math.max(0, Math.min(maxTarget, (audio.currentTime || 0) + deltaSec));
    try { audio.currentTime = nextSec; } catch {}
    updateProgressUI(nextSec, stableDur);
    syncSubtitles(nextSec, true);
    applyKaraokeFrame(nextSec);
    syncVideoTime(nextSec, { forceSeek: true });
    scheduleNextSubtitleCue(nextSec);
}

function adjustVolumeBy(delta) {
    cancelVolumeFade();
    currentVolume = clampNum(currentVolume + delta, 0, 1, currentVolume);
    if (isMuted && delta > 0 && currentVolume > 0) isMuted = false;
    if (audio) {
        audio.volume = isMuted ? 0 : Math.max(0, Math.min(1, currentVolume * maxVolumeScale));
    }
    updateVolumeUI(currentVolume);
    saveState();
}

function executeHotkeyAction(actionId, e) {
    switch (actionId) {
        case 'playPause':
            if (isPlaying) pauseSong();
            else playSong();
            return true;
        case 'prevTrack':
            handlePrevAction();
            return true;
        case 'nextTrack':
            doTransition(nextSong);
            return true;
        case 'seekBack':
            if (e?.shiftKey) handlePrevAction();
            else seekBySeconds(-5);
            return true;
        case 'seekForward':
            if (e?.shiftKey) doTransition(nextSong);
            else seekBySeconds(5);
            return true;
        case 'volumeUp':
            adjustVolumeBy(0.05);
            return true;
        case 'volumeDown':
            adjustVolumeBy(-0.05);
            return true;
        case 'mute':
            muteIcon?.click();
            return true;
        case 'shuffle':
            shuffleBtn?.click();
            return true;
        case 'repeat':
            repeatBtn?.click();
            return true;
        case 'subtitles':
            subtitleBtn?.click();
            return true;
        default:
            return false;
    }
}

function updateMediaSessionMetadata(song) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata !== 'function' || !song) {
        return;
    }
    const title = getDisplayTitle(song);
    const artist = getDisplayArtist(song);
    const safeCover = song.coverImage ? sanitizeDisplayImgUrl(song.coverImage) : '';
    let artwork = [];
    if (safeCover && !safeCover.startsWith('blob:null/')) {
        try {
            const abs = new URL(encodeRelativeAssetUrl(safeCover), window.location.href);
            if (/^(?:https?|data|blob):$/i.test(abs.protocol)) artwork = [{ src: abs.href }];
        } catch {}
    }
    try {
        navigator.mediaSession.metadata = new MediaMetadata({ title, artist, artwork });
    } catch {
        try {
            navigator.mediaSession.metadata = new MediaMetadata({ title, artist, artwork: [] });
        } catch {}
    }
}

function initMediaSessionHandlers() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const bind = (action, fn) => {
        try { ms.setActionHandler(action, () => { if (isLocalHotkeysEnabled) fn(); }); } catch {}
    };
    bind('play', () => playSong());
    bind('pause', () => pauseSong());
    bind('previoustrack', () => handlePrevAction());
    bind('nexttrack', () => doTransition(nextSong));
    bind('seekbackward', () => seekBySeconds(-5));
    bind('seekforward', () => seekBySeconds(5));
}
initMediaSessionHandlers();

appWrapper?.addEventListener('mousedown', (e) => {
    const tgt = e.target;
    if (tgt && tgt.closest('input, textarea, select, button, a, label, [role="button"], [tabindex]')) return;
    try { appWrapper.focus({ preventScroll: true }); } catch {}
});

window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const hasBlockingModal = Boolean(
        confirmDeleteModal?.classList.contains('show') ||
        restoreModal?.classList.contains('show') ||
        addSongModal?.classList.contains('show') ||
        creditModal?.classList.contains('show')
    );
    if (e.key === 'Escape' && !e.defaultPrevented && !hasBlockingModal && plDropdownMenu?.style.display !== 'none') {
        e.preventDefault();
        e.stopPropagation();
        if (plDropdownManage?.style.display !== 'none') {
            setPlaylistRenameMode(null);
        } else {
            closePlaylistDropdown();
        }
        return;
    }
    if (e.key === 'Escape' && !e.defaultPrevented && addSongModal?.classList.contains('show') && !confirmDeleteModal?.classList.contains('show')) {
        e.preventDefault();
        e.stopPropagation();
        if (addSongTitleOsk?.style.display !== 'none' || addSongArtistOsk?.style.display !== 'none') {
            closeAddSongOsk('both');
        } else {
            closeAddSongModal();
        }
        return;
    }
    if (!isLocalHotkeysEnabled || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || isWallpaperPaused) return;
    if (
        confirmDeleteModal?.classList.contains('show') ||
        restoreModal?.classList.contains('show') ||
        creditModal?.classList.contains('show') ||
        addSongModal?.classList.contains('show')
    ) return;
    const tgt = e.target;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT' || tgt.isContentEditable || tgt.getAttribute?.('role') === 'combobox' || tgt.closest?.('[role="combobox"]'))) {
        return;
    }
    if (plDropdownMenu?.style.display !== 'none' || presetCustomOptions?.style.display !== 'none') {
        return;
    }

    const byKey = normalizeHotkeyValue(e.key);
    const byCode = codeToHotkeyValue(e.code);
    if (!byKey && !byCode) return;
    if (byKey === ' ' || byCode === ' ') {
        const activeTag = document.activeElement?.tagName;
        const activeRole = document.activeElement?.getAttribute?.('role');
        if (activeTag === 'BUTTON' || activeTag === 'A' || activeTag === 'INPUT' || activeRole === 'button') {
            return;
        }
    }
    const matched = (byKey && HOTKEY_ACTIONS.find((act) => localHotkeyMap[act.id] === byKey))
        || (byCode && e.key !== 'Dead' && HOTKEY_ACTIONS.find((act) => localHotkeyMap[act.id] === byCode));
    const NON_REPEAT_HOTKEYS = new Set(['playPause', 'prevTrack', 'nextTrack', 'mute', 'shuffle', 'repeat', 'subtitles']);
    if (e.repeat && matched && NON_REPEAT_HOTKEYS.has(matched.id)) {
        e.preventDefault();
        return;
    }
    if (matched && executeHotkeyAction(matched.id, e)) {
        e.preventDefault();
    }
}, true);

// =========================================================================
// CUSTOM BACKUP TRANSFER (.spbackup — custom uploads only)
// =========================================================================
const SPBK_MAGIC = 'SPBK0001';
const SPBK_MAX_MANIFEST_BYTES = 64 * 1024 * 1024;
const SPBK_MIME_EXT_MAP = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/bmp': 'bmp',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/flac': 'flac',
    'audio/x-flac': 'flac',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/wave': 'wav',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/x-aac': 'aac',
    'audio/opus': 'opus',
    'audio/webm': 'webm',
    'video/webm': 'webm',
    'video/mp4': 'mp4',
    'video/ogg': 'ogv'
};
const SPBK_KIND_EXTS = {
    bg: new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp']),
    cover: new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp']),
    audio: new Set(['mp3', 'flac', 'ogg', 'wav', 'm4a', 'aac', 'opus', 'webm']),
    mv: new Set(['webm', 'mp4', 'ogv'])
};
let isCustomTransferBusy = false;

function ensureFileNameExt(rawName, mime, fallbackKind) {
    const allowed = SPBK_KIND_EXTS[fallbackKind] || SPBK_KIND_EXTS.audio;
    const cleanBase = String(rawName || fallbackKind || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'file';
    const dotIdx = cleanBase.lastIndexOf('.');
    const existingExt = dotIdx > 0 ? cleanBase.slice(dotIdx + 1).toLowerCase() : '';
    if (existingExt && allowed.has(existingExt)) return cleanBase;
    const mimeExt = SPBK_MIME_EXT_MAP[String(mime || '').split(';')[0].trim().toLowerCase()] || '';
    if (mimeExt && allowed.has(mimeExt)) return `${cleanBase}.${mimeExt}`;
    const defaultExt = fallbackKind === 'bg' || fallbackKind === 'cover' ? 'png' : (fallbackKind === 'mv' ? 'webm' : 'mp3');
    return `${cleanBase}.${defaultExt}`;
}

function stripDangerousKeys(val) {
    if (Array.isArray(val)) return val.map(stripDangerousKeys);
    if (!val || typeof val !== 'object') return val;
    const out = Object.create(null);
    for (const [k, v] of Object.entries(val)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        out[k] = stripDangerousKeys(v);
    }
    return out;
}

async function fetchLocalCustomBlob(url) {
    const safe = sanitizeAssetUrl(url, false);
    if (!safe) return null;
    try {
        const res = await fetch(encodeRelativeAssetUrl(safe));
        if (!res.ok) return null;
        const blob = await res.blob();
        return (blob && blob.size > 0) ? blob : null;
    } catch {
        return null;
    }
}

async function fetchLocalCustomText(url) {
    const safe = sanitizeAssetUrl(url, false);
    if (!safe) return '';
    try {
        const res = await fetch(encodeRelativeAssetUrl(safe));
        if (!res.ok) return '';
        return await res.text();
    } catch {
        return '';
    }
}

function remapTransferStateKeys(rawState, songKeyMap, bgKeyMap, droppedSongKeys = null, droppedBgKeys = null) {
    if (!rawState || typeof rawState !== 'object' || Array.isArray(rawState)) return null;
    const clean = sanitizePlainObject(rawState);
    if (!clean || Array.isArray(clean)) return null;
    const mapSong = (k) => (typeof k === 'string' && songKeyMap.has(k) ? songKeyMap.get(k) : k);
    const mapBg = (k) => (typeof k === 'string' && bgKeyMap.has(k) ? bgKeyMap.get(k) : k);
    const isDroppedSong = (k) => Boolean(droppedSongKeys && typeof k === 'string' && droppedSongKeys.has(k));
    const isDroppedBg = (k) => Boolean(droppedBgKeys && typeof k === 'string' && droppedBgKeys.has(k));
    const mapSongArr = (arr) => (Array.isArray(arr) ? arr.filter((k) => !isDroppedSong(k)).map(mapSong) : arr);
    const mapBgArr = (arr) => (Array.isArray(arr) ? arr.filter((k) => !isDroppedBg(k)).map(mapBg) : arr);
    const mapPrefs = (prefs) => {
        if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return prefs;
        const out = Object.create(null);
        for (const [k, v] of Object.entries(prefs)) {
            if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
            if (isDroppedSong(k)) continue;
            out[mapSong(k)] = v;
        }
        return out;
    };

    if (typeof clean.currentBgKey === 'string') {
        if (isDroppedBg(clean.currentBgKey)) delete clean.currentBgKey;
        else clean.currentBgKey = mapBg(clean.currentBgKey);
    }
    if (typeof clean.userChosenBgKey === 'string') {
        if (isDroppedBg(clean.userChosenBgKey)) delete clean.userChosenBgKey;
        else clean.userChosenBgKey = mapBg(clean.userChosenBgKey);
    }
    clean.bgOrderUrls = mapBgArr(clean.bgOrderUrls);
    clean.deletedBgUrls = mapBgArr(clean.deletedBgUrls);
    clean.permanentlyDeletedBgUrls = mapBgArr(clean.permanentlyDeletedBgUrls);

    clean.playlistOrder = mapSongArr(clean.playlistOrder);
    clean.deletedSongKeys = mapSongArr(clean.deletedSongKeys);
    clean.permanentlyDeletedSongKeys = mapSongArr(clean.permanentlyDeletedSongKeys);
    clean.prefs = mapPrefs(clean.prefs);

    if (Array.isArray(clean.playlists)) {
        clean.playlists = clean.playlists.map((pl) => {
            if (!pl || typeof pl !== 'object') return pl;
            const copy = sanitizePlainObject(pl);
            if (!copy) return pl;
            copy.order = mapSongArr(copy.order);
            copy.prefs = mapPrefs(copy.prefs);
            if (typeof copy.currentSongKey === 'string') {
                copy.currentSongKey = isDroppedSong(copy.currentSongKey) ? '' : mapSong(copy.currentSongKey);
            }
            return copy;
        });
    }
    return clean;
}

function setTransferBtnLoading(mode) {
    const setBtn = (btn, active, baseIcon, spinIcon) => {
        if (!btn) return;
        btn.classList.toggle('is-loading', active);
        btn.disabled = Boolean(mode);
        btn.setAttribute('aria-busy', active ? 'true' : 'false');
        const ic = btn.querySelector('i');
        if (ic) {
            ic.classList.remove(active ? baseIcon : spinIcon);
            ic.classList.add(active ? spinIcon : baseIcon);
        }
    };
    setBtn(exportCustomBtn, mode === 'export', 'fa-file-export', 'fa-spinner');
    setBtn(importCustomBtn, mode === 'import', 'fa-file-import', 'fa-spinner');
}

async function exportCustomBackupBundle({ returnBlob = false } = {}) {
    if (isCustomTransferBusy) return { ok: false, busy: true };
    isCustomTransferBusy = true;
    if (!returnBlob) setTransferBtnLoading('export');
    try {
        const snapshot = (typeof captureStateSnapshot === 'function') ? captureStateSnapshot({ includePlaylists: true }) : null;
        const exportedPresets = Array.isArray(userPresets)
            ? userPresets
                .slice(0, MAX_PRESETS)
                .filter((p) => p && typeof p.name === 'string' && p.name.trim() && p.state && typeof p.state === 'object')
                .map((p) => ({ name: p.name.slice(0, 48), state: sanitizePlainObject(p.state) }))
            : [];
        const manifest = {
            version: 1,
            exportedAt: new Date().toISOString(),
            songs: [],
            bgs: [],
            state: snapshot,
            userPresets: exportedPresets
        };
        const blobParts = [];
        let dataOffset = 0;

        const appendBlob = (blob, name, fallbackKind) => {
            if (!(blob instanceof Blob) || blob.size <= 0) return null;
            const mime = blob.type || '';
            const safeName = ensureFileNameExt(name, mime, fallbackKind);
            const desc = { offset: dataOffset, size: blob.size, name: safeName, mime };
            blobParts.push(blob);
            dataOffset += blob.size;
            return desc;
        };

        const excludedSongKeys = new Set();
        const excludedBgKeys = new Set();
        const isSongExcluded = (k) => Boolean(k && (deletedSongKeys.has(k) || permanentlyDeletedSongKeys.has(k)));
        const isBgExcluded = (k) => Boolean(k && (deletedBgUrls.has(k) || permanentlyDeletedBgUrls.has(k)));

        if (!isHttpOrigin()) {
            const [rawBgs, rawSongs] = await Promise.all([
                idbGetAll('custom_bgs'),
                idbGetAll('custom_songs')
            ]);
            for (const bg of (Array.isArray(rawBgs) ? rawBgs : [])) {
                if (!bg || !(bg.blob instanceof Blob)) continue;
                const srcKey = `idb-bg:${bg.id}`;
                if (isBgExcluded(srcKey)) { excludedBgKeys.add(srcKey); continue; }
                const fileDesc = appendBlob(bg.blob, bg.name || 'Custom BG', 'bg');
                if (fileDesc) {
                    manifest.bgs.push({ sourceKey: srcKey, name: bg.name || 'Custom BG', file: fileDesc });
                }
            }
            for (const s of (Array.isArray(rawSongs) ? rawSongs : [])) {
                if (!s || s.isBuiltinOverride || !(s.audioBlob instanceof Blob)) continue;
                const srcKey = `idb-song:${s.id}`;
                if (isSongExcluded(srcKey)) { excludedSongKeys.add(srcKey); continue; }
                const legacyMvAsAudio = Boolean(s.mvAsAudio || (s.mvBlob && MV_EXTENSIONS.includes(getFileExtLower(s.audioName || ''))));
                const audioDesc = appendBlob(s.audioBlob, s.audioName || s.title || 'audio', legacyMvAsAudio ? 'mv' : 'audio');
                if (!audioDesc) continue;
                const coverDesc = (s.coverBlob instanceof Blob) ? appendBlob(s.coverBlob, s.coverBlob.name || s.title || 'cover', 'cover') : null;
                const mvDesc = (!legacyMvAsAudio && s.mvBlob instanceof Blob) ? appendBlob(s.mvBlob, s.mvBlob.name || s.title || 'mv', 'mv') : null;
                const srtMap = {};
                if (s.srtMap && typeof s.srtMap === 'object') {
                    for (const lang of SUB_LANGS) {
                        if (typeof s.srtMap[lang] === 'string' && s.srtMap[lang].trim()) {
                            srtMap[lang] = s.srtMap[lang];
                        }
                    }
                }
                if (Object.keys(srtMap).length === 0 && typeof s.srtText === 'string' && s.srtText.trim()) {
                    srtMap[uiLanguage || 'ja'] = s.srtText;
                }
                manifest.songs.push({
                    sourceKey: srcKey,
                    title: s.title || 'Custom Track',
                    artist: s.artist || '',
                    mvAsAudio: legacyMvAsAudio,
                    durationSec: Number(s.durationSec) || 0,
                    defaultBgKey: typeof s.defaultBgKey === 'string' ? s.defaultBgKey : '',
                    audio: audioDesc,
                    cover: coverDesc,
                    mv: mvDesc,
                    srtMap
                });
            }
        } else if (localDiskApiAvailable) {
            const useLazyDiskParts = !returnBlob;
            const appendDiskUrl = async (url, name, fallbackKind) => {
                if (!url) return null;
                if (!useLazyDiskParts) {
                    const blob = await fetchLocalCustomBlob(url);
                    return appendBlob(blob, name, fallbackKind);
                }
                try {
                    const r = await fetch(encodeRelativeAssetUrl(url), { method: 'HEAD', cache: 'no-store' });
                    if (!r.ok) return null;
                    const size = Number(r.headers.get('content-length') || 0);
                    if (!Number.isInteger(size) || size <= 0) return null;
                    const mime = String(r.headers.get('content-type') || '').split(';')[0].trim();
                    const safeName = ensureFileNameExt(name, mime, fallbackKind);
                    const desc = { offset: dataOffset, size, name: safeName, mime };
                    blobParts.push({ fetchUrl: url, size });
                    dataOffset += size;
                    return desc;
                } catch {
                    return null;
                }
            };
            for (const bg of diskCustomBgs) {
                if (!bg || !bg.bg) continue;
                const srcKey = getBgBinKey(bg);
                if (isBgExcluded(srcKey)) { excludedBgKeys.add(srcKey); continue; }
                const fileDesc = await appendDiskUrl(bg.bg, bg.name || 'Custom BG', 'bg');
                if (fileDesc) {
                    manifest.bgs.push({ sourceKey: srcKey, name: bg.name || 'Custom BG', file: fileDesc });
                }
            }
            for (const s of diskCustomSongs) {
                if (!s || !s.musicFile) continue;
                const srcKey = getSongKey(s);
                if (isSongExcluded(srcKey)) { excludedSongKeys.add(srcKey); continue; }
                const mvAsAudio = Boolean(s.mv && s.mv === s.musicFile);
                const audioDesc = await appendDiskUrl(s.musicFile, s.audioName || s.title || 'audio', mvAsAudio ? 'mv' : 'audio');
                if (!audioDesc) continue;
                const coverDesc = s.coverImage ? await appendDiskUrl(s.coverImage, (s.coverImage && splitUrlDirAndBase(s.coverImage).filename) || s.title || 'cover', 'cover') : null;
                const mvDesc = (!mvAsAudio && s.mv) ? await appendDiskUrl(s.mv, (s.mv && splitUrlDirAndBase(s.mv).filename) || s.title || 'mv', 'mv') : null;
                const srtMap = {};
                if (s.subtitle && typeof s.subtitle === 'object') {
                    for (const lang of SUB_LANGS) {
                        if (typeof s.subtitle[lang] === 'string' && s.subtitle[lang]) {
                            const txt = await fetchLocalCustomText(s.subtitle[lang]);
                            if (txt.trim()) srtMap[lang] = txt;
                        }
                    }
                }
                manifest.songs.push({
                    sourceKey: srcKey,
                    title: s.title || 'Custom Track',
                    artist: s.artist || '',
                    mvAsAudio,
                    durationSec: Number(s.durationSec) || 0,
                    defaultBgKey: typeof s.defaultBgKey === 'string' ? s.defaultBgKey : '',
                    audio: audioDesc,
                    cover: coverDesc,
                    mv: mvDesc,
                    srtMap
                });
            }
        }
        if (manifest.state && (excludedSongKeys.size > 0 || excludedBgKeys.size > 0)) {
            manifest.state = remapTransferStateKeys(manifest.state, new Map(), new Map(), excludedSongKeys, excludedBgKeys);
        }

        const playlistCount = Array.isArray(manifest.state?.playlists) ? manifest.state.playlists.length : 0;
        const presetCount = manifest.userPresets.length;
        if (manifest.songs.length === 0 && manifest.bgs.length === 0 && !manifest.state && presetCount === 0) {
            if (!returnBlob && typeof showUploadToast === 'function') {
                showUploadToast(t('exportCustomEmpty', 'No custom data to export.'));
            }
            return { ok: false, empty: true };
        }

        const encoder = new TextEncoder();
        const manifestBytes = encoder.encode(JSON.stringify(manifest));
        if (manifestBytes.byteLength > SPBK_MAX_MANIFEST_BYTES) {
            throw new Error('Manifest exceeds max size');
        }
        const headerBytes = new Uint8Array(12);
        for (let i = 0; i < 8; i++) headerBytes[i] = SPBK_MAGIC.charCodeAt(i);
        new DataView(headerBytes.buffer).setUint32(8, manifestBytes.byteLength, true);

        const hasLazyParts = blobParts.some((p) => p && typeof p.fetchUrl === 'string');
        const streamParts = [headerBytes, manifestBytes, ...blobParts];
        const bundleBlob = hasLazyParts ? null : new Blob(streamParts, { type: 'application/octet-stream' });
        if (returnBlob) {
            return {
                ok: true,
                blob: bundleBlob,
                songCount: manifest.songs.length,
                bgCount: manifest.bgs.length,
                presetCount,
                playlistCount
            };
        }

        const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const fileName = `songplayer-custom-backup-${stamp}.spbackup`;
        const isWeEnv = !isHttpOrigin()
            || typeof window.wallpaperRegisterAudioListener === 'function'
            || typeof window.wallpaperRegisterMediaPropertiesListener === 'function';

        if (isWeEnv || hasLazyParts) {
            const savedViaLocal = await trySaveBackupViaLocalServer(hasLazyParts ? streamParts : bundleBlob, fileName);
            if (savedViaLocal.handled) {
                if (savedViaLocal.cancelled) {
                    return { ok: false, cancelled: true };
                }
                if (savedViaLocal.saved) {
                    if (typeof showUploadToast === 'function') {
                        const baseMsg = t('exportCustomDone', 'Exported $1 song(s), $2 BG(s), $3 preset(s), $4 playlist(s).')
                            .replace('$1', () => String(manifest.songs.length))
                            .replace('$2', () => String(manifest.bgs.length))
                            .replace('$3', () => String(presetCount))
                            .replace('$4', () => String(playlistCount));
                        showUploadToast(savedViaLocal.filename ? `${baseMsg} (${savedViaLocal.filename})` : baseMsg);
                    }
                    return { ok: true, songCount: manifest.songs.length, bgCount: manifest.bgs.length, presetCount, playlistCount, path: savedViaLocal.path };
                }
            }
            if (typeof showUploadToast === 'function') {
                showUploadToast(t('exportBlockedWe', 'Wallpaper Engine blocks browser downloads. Start Run_SongPlayer.bat or export in Chrome/Edge.'), null, 5500);
            }
            return { ok: false, blocked: true };
        }

        const url = URL.createObjectURL(bundleBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 15000);
        if (typeof showUploadToast === 'function') {
            showUploadToast(
                t('exportCustomDone', 'Exported $1 song(s), $2 BG(s), $3 preset(s), $4 playlist(s).')
                    .replace('$1', () => String(manifest.songs.length))
                    .replace('$2', () => String(manifest.bgs.length))
                    .replace('$3', () => String(presetCount))
                    .replace('$4', () => String(playlistCount))
            );
        }
        return { ok: true, songCount: manifest.songs.length, bgCount: manifest.bgs.length, presetCount, playlistCount };
    } catch {
        if (!returnBlob && typeof showUploadToast === 'function') {
            showUploadToast(t('exportCustomFailed', 'Failed to export custom backup.'));
        }
        return { ok: false, error: true };
    } finally {
        isCustomTransferBusy = false;
        setTransferBtnLoading(null);
    }
}

function getPlaylistContentSignature(pl) {
    if (!pl || typeof pl !== 'object') return '[]';
    const checkedSet = new Set();
    const hasExplicitPrefs = Boolean(pl.prefs && typeof pl.prefs === 'object' && Object.keys(pl.prefs).length > 0);
    if (hasExplicitPrefs) {
        for (const [k, v] of Object.entries(pl.prefs)) {
            if (typeof k === 'string' && k.length > 0 && v === true) {
                checkedSet.add(k);
            }
        }
    } else if ((pl.isDefault || pl.id === 'default') && Array.isArray(pl.order)) {
        for (const k of pl.order) {
            if (typeof k === 'string' && k.length > 0) checkedSet.add(k);
        }
    }
    const orderedChecked = [];
    const seen = new Set();
    if (Array.isArray(pl.order)) {
        for (const k of pl.order) {
            if (typeof k === 'string' && checkedSet.has(k) && !seen.has(k)) {
                seen.add(k);
                orderedChecked.push(k);
            }
        }
    }
    const extras = [];
    for (const k of checkedSet) {
        if (!seen.has(k)) extras.push(k);
    }
    extras.sort();
    return JSON.stringify([...orderedChecked, ...extras]);
}

function mergeImportedPlaylists(rawPlaylists, requestedActiveId) {
    ensureInitialPlaylist();
    const existing = userPlaylists
        .map((pl, idx) => normalizePlaylistEntry(pl, idx))
        .filter(Boolean);
    if (!Array.isArray(rawPlaylists) || rawPlaylists.length === 0) {
        return { mergedPlaylists: existing, importedPlaylistsCount: 0, resolvedActiveId: activePlaylistId };
    }
    const merged = existing.map((pl) => ({
        ...pl,
        order: [...pl.order],
        prefs: { ...pl.prefs }
    }));
    const usedIds = new Set(merged.map((p) => p.id));
    const allocateCustomPlaylistId = (preferredId, idx) => {
        if (typeof preferredId === 'string' && preferredId && preferredId !== 'default' && !usedIds.has(preferredId)) {
            usedIds.add(preferredId);
            return preferredId;
        }
        let cand = '';
        do {
            cand = `pl-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
        } while (usedIds.has(cand));
        usedIds.add(cand);
        return cand;
    };

    let importedCount = 0;
    let resolvedActiveId = '';

    for (let i = 0; i < rawPlaylists.length; i++) {
        const inc = normalizePlaylistEntry(rawPlaylists[i], i);
        if (!inc) continue;
        const wasRequestedActive = Boolean(requestedActiveId && inc.id === requestedActiveId);
        const incIsDefault = Boolean(inc.isDefault || inc.id === 'default');
        const baseName = inc.name;
        const incPrefs = { ...inc.prefs };
        if (incIsDefault && Object.keys(incPrefs).length === 0 && inc.order.length > 0) {
            for (const k of inc.order) incPrefs[k] = true;
        }
        const incSig = getPlaylistContentSignature({ ...inc, prefs: incPrefs });

        let exactDup = null;
        if (incIsDefault) {
            const localDef = merged.find((p) => p.isDefault || p.id === 'default');
            if (localDef && getPlaylistContentSignature(localDef) === incSig) {
                exactDup = localDef;
            }
        }
        if (!exactDup) {
            const directNameMatch = merged.find((p) => p.name.toLowerCase() === baseName.toLowerCase());
            if (directNameMatch && getPlaylistContentSignature(directNameMatch) === incSig) {
                exactDup = directNameMatch;
            }
        }

        let targetName = '';
        if (!exactDup) {
            if (!merged.some((p) => p.name.toLowerCase() === baseName.toLowerCase())) {
                targetName = baseName;
            } else {
                for (let n = 2; n <= 99; n++) {
                    const suffix = `_${n}`;
                    const cand = `${baseName.slice(0, MAX_PLAYLIST_NAME_LEN - suffix.length)}${suffix}`;
                    const existingCand = merged.find((p) => p.name.toLowerCase() === cand.toLowerCase());
                    if (existingCand) {
                        if (getPlaylistContentSignature(existingCand) === incSig) {
                            exactDup = existingCand;
                            break;
                        }
                        continue;
                    }
                    if (!targetName) targetName = cand;
                }
            }
        }

        if (exactDup) {
            if (wasRequestedActive) resolvedActiveId = exactDup.id;
            continue;
        }

        if (targetName && merged.length < MAX_PLAYLISTS) {
            const newId = allocateCustomPlaylistId(incIsDefault ? '' : inc.id, i);
            merged.push({
                id: newId,
                name: targetName,
                isDefault: false,
                order: [...inc.order],
                prefs: incPrefs,
                currentSongKey: inc.currentSongKey
            });
            importedCount++;
            if (wasRequestedActive) resolvedActiveId = newId;
        }
    }
    if (!resolvedActiveId) {
        resolvedActiveId = merged.find((p) => p.id === activePlaylistId)?.id || merged[0]?.id || 'default';
    }
    return { mergedPlaylists: merged, importedPlaylistsCount: importedCount, resolvedActiveId };
}

function isBackupReadableFile(file) {
    return Boolean(file && ((file instanceof Blob) || (file.isRemoteBackupFile && typeof file.slice === 'function' && Number.isInteger(file.size))));
}

async function peekCustomBackupManifest(file) {
    if (!isBackupReadableFile(file) || file.size < 12) return null;
    try {
        const headBuf = await file.slice(0, 12).arrayBuffer();
        const headBytes = new Uint8Array(headBuf);
        let magic = '';
        for (let i = 0; i < 8; i++) magic += String.fromCharCode(headBytes[i]);
        if (magic !== SPBK_MAGIC) return null;
        const manifestLen = new DataView(headBuf).getUint32(8, true);
        if (manifestLen <= 0 || manifestLen > SPBK_MAX_MANIFEST_BYTES || (12 + manifestLen) > file.size) return null;
        const manifestBuf = await file.slice(12, 12 + manifestLen).arrayBuffer();
        const manifest = stripDangerousKeys(JSON.parse(new TextDecoder().decode(manifestBuf)));
        if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.songs) || !Array.isArray(manifest.bgs)) return null;
        return manifest;
    } catch {
        return null;
    }
}

async function importCustomBackupBundle(file, { applySettings = true } = {}) {
    if (!isBackupReadableFile(file)) return { ok: false, invalid: true };
    if (isCustomTransferBusy) return { ok: false, busy: true };
    isCustomTransferBusy = true;
    setTransferBtnLoading('import');
    try {
        if (file.size < 12) throw new Error('Too small');
        const headBuf = await file.slice(0, 12).arrayBuffer();
        const headBytes = new Uint8Array(headBuf);
        let magic = '';
        for (let i = 0; i < 8; i++) magic += String.fromCharCode(headBytes[i]);
        if (magic !== SPBK_MAGIC) throw new Error('Bad magic');

        const manifestLen = new DataView(headBuf).getUint32(8, true);
        if (manifestLen <= 0 || manifestLen > SPBK_MAX_MANIFEST_BYTES || (12 + manifestLen) > file.size) {
            throw new Error('Bad manifest length');
        }

        const manifestBuf = await file.slice(12, 12 + manifestLen).arrayBuffer();
        const rawManifest = JSON.parse(new TextDecoder().decode(manifestBuf));
        const manifest = stripDangerousKeys(rawManifest);
        if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.songs) || !Array.isArray(manifest.bgs)) {
            throw new Error('Bad manifest schema');
        }
        if (manifest.songs.length > MAX_CUSTOM_SONGS || manifest.bgs.length > MAX_CUSTOM_BGS) {
            throw new Error('Bundle exceeds limits');
        }

        if (typeof showUploadToast === 'function') {
            showUploadToast(t('importCustomProgress', 'Importing custom backup...'));
        }

        if (isHttpOrigin() && (!localDiskApiAvailable || !localDiskApiToken)) {
            await refreshLocalDiskApiToken();
        }

        const dataStart = 12 + manifestLen;
        const slicePart = async (part, maxBytes, fallbackKind, overrideName = '') => {
            if (!part || typeof part !== 'object') return null;
            if (!Number.isInteger(part.offset) || !Number.isInteger(part.size)) return null;
            if (part.offset < 0 || part.size <= 0 || part.size > maxBytes) return null;
            if ((dataStart + part.offset + part.size) > file.size) return null;
            const mime = typeof part.mime === 'string' ? part.mime : '';
            const safeName = ensureFileNameExt(overrideName || part.name, mime, fallbackKind);
            const rawSlice = file.slice(dataStart + part.offset, dataStart + part.offset + part.size, mime);
            if (file.isRemoteBackupFile) {
                try {
                    const blob = await rawSlice.blob();
                    return new File([blob], safeName, { type: mime });
                } catch {
                    return null;
                }
            }
            return new File([rawSlice], safeName, { type: mime });
        };

        let importedSongs = 0;
        let importedBgs = 0;
        let importedPresets = 0;
        let skipped = 0;
        let failed = 0;
        let firstError = '';

        const prevPlayingSongKey = playlist[currentIndex] ? getSongKey(playlist[currentIndex]) : '';
        const prevActivePlaylistId = activePlaylistId;
        const wasPlayingBeforeImport = isPlaying;

        const songKeyMap = new Map();
        const bgKeyMap = new Map();
        const failedSongKeys = new Set();
        const failedBgKeys = new Set();

        const httpBlocked = isHttpOrigin() && !localDiskApiAvailable;
        if (httpBlocked && (manifest.bgs.length > 0 || manifest.songs.length > 0)) {
            failed = manifest.bgs.length + manifest.songs.length;
            firstError = 'Local .bat server is not running (run Run_SongPlayer.bat).';
            for (const b of manifest.bgs) {
                if (b && typeof b.sourceKey === 'string' && b.sourceKey) failedBgKeys.add(b.sourceKey);
            }
            for (const s of manifest.songs) {
                if (s && typeof s.sourceKey === 'string' && s.sourceKey) failedSongKeys.add(s.sourceKey);
            }
        }

        const existingBgByHash = new Map();
        const addExistingBgHash = (b, sha, sz) => {
            if (!b || !sha || !sz) return;
            const sig = `${sha}:${sz}`;
            if (!existingBgByHash.has(sig)) existingBgByHash.set(sig, b);
        };
        for (const b of [...diskCustomBgs, ...idbCustomBgs]) {
            if (b && b.fileSha256 && b.fileSize) addExistingBgHash(b, b.fileSha256, b.fileSize);
            else if (b && b.bg && !b.isIdbCustom) {
                const h = await fetchUrlSha256AndSize(b.bg);
                if (h) addExistingBgHash(b, h.sha256, h.size);
            }
        }
        if (!isHttpOrigin()) {
            const rawIdbBgs = await idbGetAll('custom_bgs').catch(() => []);
            for (const rec of (rawIdbBgs || [])) {
                if (!rec || !rec.id || !(rec.blob instanceof Blob)) continue;
                const runtime = idbCustomBgs.find((x) => x.idbId === rec.id);
                if (!runtime) continue;
                const sha = rec.fileSha256 || runtime.fileSha256 || await computeBlobSha256(rec.blob);
                const sz = Number(rec.fileSize) || runtime.fileSize || rec.blob.size;
                addExistingBgHash(runtime, sha, sz);
            }
        }

        for (const bgRec of (httpBlocked ? [] : manifest.bgs)) {
            if (!bgRec || typeof bgRec !== 'object') { failed++; continue; }
            const bgName = String(bgRec.name || '').trim() || stripFileExt(bgRec.file?.name || '') || 'Custom BG';
            const extPart = ensureFileNameExt(bgRec.file?.name || '', bgRec.file?.mime || '', 'bg').split('.').pop();
            const safeBgFileName = `${bgName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'Custom BG'}.${extPart}`;
            const bgFile = await slicePart(bgRec.file, MAX_IMAGE_BYTES, 'bg', safeBgFileName);
            if (!bgFile) {
                failed++;
                if (typeof bgRec.sourceKey === 'string' && bgRec.sourceKey) failedBgKeys.add(bgRec.sourceKey);
                if (!firstError) firstError = `Invalid background slice: ${bgName}`;
                continue;
            }
            const bgSha = await computeBlobSha256(bgFile);
            const existingBg = bgSha ? existingBgByHash.get(`${bgSha}:${bgFile.size}`) : null;
            if (existingBg) {
                if (typeof bgRec.sourceKey === 'string' && bgRec.sourceKey) {
                    const existKey = getBgBinKey(existingBg);
                    if (existKey) bgKeyMap.set(bgRec.sourceKey, existKey);
                }
                skipped++;
                continue;
            }
            const count = await addIdbCustomBgFiles([bgFile], { selectNewBg: false });
            if (count > 0) {
                const list = localDiskApiAvailable ? diskCustomBgs : idbCustomBgs;
                const newest = list[list.length - 1];
                if (newest) {
                    if (bgSha) addExistingBgHash(newest, bgSha, bgFile.size);
                    if (typeof bgRec.sourceKey === 'string' && bgRec.sourceKey) {
                        const newKey = getBgBinKey(newest);
                        if (newKey) bgKeyMap.set(bgRec.sourceKey, newKey);
                    }
                }
                importedBgs += count;
            } else {
                failed++;
                if (typeof bgRec.sourceKey === 'string' && bgRec.sourceKey) failedBgKeys.add(bgRec.sourceKey);
                if (!firstError) firstError = `Failed to save BG "${bgName}"`;
            }
        }

        const existingSongByHash = new Map();
        const addExistingSongHash = (s, sha, sz) => {
            if (!s || !sha || !sz) return;
            const key = `${sha}:${sz}`;
            if (!existingSongByHash.has(key)) existingSongByHash.set(key, s);
        };
        for (const s of [...diskCustomSongs, ...idbCustomSongs]) {
            if (s && s.audioSha256 && s.audioSize) addExistingSongHash(s, s.audioSha256, s.audioSize);
            else if (s && s.musicFile && !s.isIdbCustom) {
                const h = await fetchUrlSha256AndSize(s.musicFile);
                if (h) addExistingSongHash(s, h.sha256, h.size);
            }
        }
        if (!isHttpOrigin()) {
            const rawIdbSongs = await idbGetAll('custom_songs').catch(() => []);
            for (const rec of (rawIdbSongs || [])) {
                if (!rec || !rec.id || rec.isBuiltinOverride || !(rec.audioBlob instanceof Blob)) continue;
                const runtime = idbCustomSongs.find((x) => x.idbId === rec.id);
                if (!runtime) continue;
                const sha = rec.audioSha256 || runtime.audioSha256 || await computeBlobSha256(rec.audioBlob);
                const sz = Number(rec.audioSize) || runtime.audioSize || rec.audioBlob.size;
                addExistingSongHash(runtime, sha, sz);
            }
        }

        for (const sRec of (httpBlocked ? [] : manifest.songs)) {
            if (!sRec || typeof sRec !== 'object') { failed++; continue; }
            const mvAsAudio = Boolean(sRec.mvAsAudio);
            const maxMv = getEffectiveMaxMvBytes();
            const audioFile = await slicePart(sRec.audio, mvAsAudio ? maxMv : MAX_AUDIO_BYTES, mvAsAudio ? 'mv' : 'audio');
            if (!audioFile) {
                failed++;
                if (typeof sRec.sourceKey === 'string' && sRec.sourceKey) failedSongKeys.add(sRec.sourceKey);
                if (!firstError) firstError = `Invalid audio slice: ${sRec.title || 'song'}`;
                continue;
            }
            const audioSha = await computeBlobSha256(audioFile);
            const sKeyHash = audioSha ? `${audioSha}:${audioFile.size}` : '';
            const existingSong = sKeyHash ? existingSongByHash.get(sKeyHash) : null;
            if (existingSong) {
                if (typeof sRec.sourceKey === 'string' && sRec.sourceKey) {
                    songKeyMap.set(sRec.sourceKey, getSongKey(existingSong));
                }
                skipped++;
                continue;
            }

            const coverFile = sRec.cover ? await slicePart(sRec.cover, MAX_IMAGE_BYTES, 'cover') : null;
            const mvFile = (!mvAsAudio && sRec.mv) ? await slicePart(sRec.mv, maxMv, 'mv') : null;
            const srtFilesMap = {};
            if (sRec.srtMap && typeof sRec.srtMap === 'object') {
                for (const lang of SUB_LANGS) {
                    const txt = sRec.srtMap[lang];
                    if (typeof txt === 'string' && txt.trim()) {
                        srtFilesMap[lang] = { text: txt };
                    }
                }
            }

            const mappedDefaultBgKey = (typeof sRec.defaultBgKey === 'string' && sRec.defaultBgKey)
                ? (bgKeyMap.get(sRec.defaultBgKey) || sRec.defaultBgKey)
                : '';
            const added = await addIdbCustomSong({
                audioFile: mvAsAudio ? null : audioFile,
                coverFile,
                mvFile: mvAsAudio ? audioFile : mvFile,
                srtFilesMap: Object.keys(srtFilesMap).length > 0 ? srtFilesMap : null,
                title: typeof sRec.title === 'string' ? sRec.title : '',
                artist: typeof sRec.artist === 'string' ? sRec.artist : '',
                defaultBgKey: mappedDefaultBgKey,
                onError: (msg) => { if (!firstError && msg) firstError = String(msg); }
            });
            if (added) {
                if (sKeyHash) existingSongByHash.set(sKeyHash, added);
                if (typeof sRec.sourceKey === 'string' && sRec.sourceKey) {
                    songKeyMap.set(sRec.sourceKey, getSongKey(added));
                }
                importedSongs++;
            } else {
                failed++;
                if (typeof sRec.sourceKey === 'string' && sRec.sourceKey) failedSongKeys.add(sRec.sourceKey);
                if (!firstError) firstError = `Failed to save song "${sRec.title || 'song'}"`;
            }
        }

        const hasMediaInManifest = (manifest.songs.length + manifest.bgs.length) > 0;
        const allMediaFailed = hasMediaInManifest && failed > 0 && importedSongs === 0 && importedBgs === 0 && skipped === 0;

        if (!allMediaFailed && Array.isArray(manifest.userPresets)) {
            for (const p of manifest.userPresets) {
                if (!p || typeof p.name !== 'string' || !p.name.trim() || !p.state || typeof p.state !== 'object' || Array.isArray(p.state)) continue;
                const cleanName = p.name.trim().slice(0, 48);
                if (builtinPresets.some((b) => b && b.name && b.name.toLowerCase() === cleanName.toLowerCase())) continue;
                const remappedPresetState = remapTransferStateKeys(p.state, songKeyMap, bgKeyMap, failedSongKeys, failedBgKeys);
                if (!remappedPresetState) continue;
                const existing = userPresets.find((u) => u && u.name.toLowerCase() === cleanName.toLowerCase());
                if (existing) {
                    if (JSON.stringify(existing.state) === JSON.stringify(remappedPresetState)) continue;
                    let uniquePresetName = '';
                    for (let n = 2; n <= 99; n++) {
                        const suffix = `_${n}`;
                        const cand = `${cleanName.slice(0, 48 - suffix.length)}${suffix}`;
                        if (!userPresets.some((u) => u && u.name.toLowerCase() === cand.toLowerCase())) {
                            uniquePresetName = cand;
                            break;
                        }
                    }
                    if (uniquePresetName && userPresets.length < MAX_PRESETS) {
                        userPresets.push({ name: uniquePresetName, builtin: false, state: remappedPresetState });
                        importedPresets++;
                    }
                } else if (userPresets.length < MAX_PRESETS) {
                    userPresets.push({ name: cleanName, builtin: false, state: remappedPresetState });
                    importedPresets++;
                }
            }
            if (importedPresets > 0) saveUserPresets();
        }

        let restoredState = false;
        let importedPlaylists = 0;
        let remappedState = null;
        if (!allMediaFailed && manifest.state && typeof manifest.state === 'object' && !Array.isArray(manifest.state)) {
            remappedState = remapTransferStateKeys(manifest.state, songKeyMap, bgKeyMap, failedSongKeys, failedBgKeys);
            if (remappedState) {
                const wasPlayingNow = isPlaying;
                const newImportedSongKeys = new Set(songKeyMap.values());
                const newImportedBgKeys = new Set(bgKeyMap.values());
                const unionKeys = (incArr, localSet, excludeSet = null) => {
                    const out = [];
                    const seen = new Set();
                    const pushKey = (k) => {
                        if (typeof k !== 'string' || !k || (excludeSet && excludeSet.has(k)) || seen.has(k)) return;
                        seen.add(k);
                        out.push(k);
                    };
                    for (const k of localSet) pushKey(k);
                    if (Array.isArray(incArr)) for (const k of incArr) pushKey(k);
                    return out;
                };
                remappedState.permanentlyDeletedSongKeys = unionKeys(remappedState.permanentlyDeletedSongKeys, permanentlyDeletedSongKeys, newImportedSongKeys);
                remappedState.deletedSongKeys = unionKeys(remappedState.deletedSongKeys, deletedSongKeys, new Set([...remappedState.permanentlyDeletedSongKeys, ...newImportedSongKeys]));
                remappedState.permanentlyDeletedBgUrls = unionKeys(remappedState.permanentlyDeletedBgUrls, permanentlyDeletedBgUrls, newImportedBgKeys);
                remappedState.deletedBgUrls = unionKeys(remappedState.deletedBgUrls, deletedBgUrls, new Set([...remappedState.permanentlyDeletedBgUrls, ...newImportedBgKeys]));

                if (Array.isArray(remappedState.playlists) && remappedState.playlists.length > 0) {
                    const { mergedPlaylists, importedPlaylistsCount, resolvedActiveId } = mergeImportedPlaylists(
                        remappedState.playlists,
                        remappedState.activePlaylistId
                    );
                    remappedState.playlists = mergedPlaylists;
                    remappedState.activePlaylistId = applySettings ? resolvedActiveId : prevActivePlaylistId;
                    importedPlaylists = importedPlaylistsCount;
                }
                plOffset = 0;
                plSearchQuery = '';
                if (plSearchInput) plSearchInput.value = '';
                if (plSearchClearBtn) plSearchClearBtn.style.display = 'none';

                if (applySettings) {
                    failedMvSrc = '';
                    applyStateObject(remappedState, { preserveUserPlaylists: false });
                    if (typeof remappedState.selectedPreset === 'string' && remappedState.selectedPreset.trim()) {
                        const rawPreset = remappedState.selectedPreset.trim().slice(0, 48);
                        savedPresetName = (rawPreset === 'Balanced (Recommended)' || rawPreset === 'Power (Max Visuals)')
                            ? 'Power (Recommended)'
                            : rawPreset;
                    }
                    if (typeof remappedState.uiLanguage === 'string' && UI_LANGS.includes(remappedState.uiLanguage) && !(pendingWeProps && pendingWeProps.ui_language !== undefined)) {
                        applyUiLanguage(remappedState.uiLanguage);
                    }
                    updateFilters();
                    applyBgTransform();
                    scheduleClockTick();
                    refreshSubtitleScheduler();
                    applyKaraokeState();
                    applyFuriganaState();
                    refreshBgSlideshow(true);
                } else {
                    applyStateObject({
                        playlists: remappedState.playlists,
                        activePlaylistId: prevActivePlaylistId,
                        deletedSongKeys: remappedState.deletedSongKeys,
                        permanentlyDeletedSongKeys: remappedState.permanentlyDeletedSongKeys,
                        deletedBgUrls: remappedState.deletedBgUrls,
                        permanentlyDeletedBgUrls: remappedState.permanentlyDeletedBgUrls
                    }, { preserveUserPlaylists: false, playlistsAndDeletesOnly: true });
                    if (prevPlayingSongKey) {
                        const keepIdx = playlist.findIndex((s) => getSongKey(s) === prevPlayingSongKey);
                        if (keepIdx >= 0) {
                            currentIndex = keepIdx;
                        } else if (playlist.length > 0) {
                            const firstSel = playlist.findIndex((s) => s && s.selected);
                            currentIndex = firstSel >= 0 ? firstSel : 0;
                        } else {
                            currentIndex = -1;
                        }
                    } else if (currentIndex < 0 || currentIndex >= playlist.length) {
                        const firstSel = playlist.findIndex((s) => s && s.selected);
                        currentIndex = firstSel >= 0 ? firstSel : (playlist.length > 0 ? 0 : -1);
                    }
                }
                if (currentIndex < 0 || currentIndex >= playlist.length) {
                    const firstSel = playlist.findIndex((s) => s && s.selected);
                    currentIndex = firstSel >= 0 ? firstSel : (playlist.length > 0 ? 0 : -1);
                }
                renderPlaylist();
                renderPlaylistDropdown();
                renderBgGrid();
                updateRestoreButtonsUI();
                populatePresetSelect(applySettings ? (savedPresetName || remappedState.selectedPreset || null) : undefined);
                const nextPlayingSongKey = playlist[currentIndex] ? getSongKey(playlist[currentIndex]) : '';
                const trackChanged = Boolean(nextPlayingSongKey && nextPlayingSongKey !== prevPlayingSongKey);
                if (playlist[currentIndex]) {
                    if (trackChanged) {
                        currentMvSrc = '';
                        const loaded = await loadSong(currentIndex);
                        if (loaded) {
                            if (wasPlayingBeforeImport && !isWallpaperPaused) playSong();
                            else if (isPlaying) pauseSong();
                        }
                    } else {
                        applyBackground();
                        if (applySettings) await updateSubtitlesData();
                    }
                } else {
                    applyBackground();
                }
                saveUserPlaylists();
                saveState();
                restoredState = Boolean(applySettings);
            }
        } else if (!allMediaFailed && importedPresets > 0) {
            populatePresetSelect();
        }

        if (typeof showUploadToast === 'function') {
            if (failed > 0) {
                const skipPart = skipped > 0 ? `, ${skipped} skipped` : '';
                const errPart = firstError ? `: ${firstError}` : '';
                showUploadToast(`Imported ${importedSongs} song(s), ${importedBgs} BG(s) — ${failed} failed${skipPart}${errPart}`);
            } else {
                const doneKey = restoredState ? 'importCustomDone' : 'importCustomDoneNoSettings';
                const doneFallback = restoredState
                    ? 'Imported $1 song(s), $2 BG(s), $3 preset(s), $5 playlist(s) ($4 skipped) + settings.'
                    : 'Imported $1 song(s), $2 BG(s), $3 preset(s), $5 playlist(s) ($4 skipped).';
                showUploadToast(
                    t(doneKey, doneFallback)
                        .replace('$1', () => String(importedSongs))
                        .replace('$2', () => String(importedBgs))
                        .replace('$3', () => String(importedPresets))
                        .replace('$4', () => String(skipped))
                        .replace('$5', () => String(importedPlaylists))
                );
            }
        }
        return { ok: !allMediaFailed, importedSongs, importedBgs, importedPresets, importedPlaylists, restoredState, skipped, failed, firstError };
    } catch {
        if (typeof showUploadToast === 'function') {
            showUploadToast(t('importCustomInvalid', 'Invalid or corrupted .spbackup file.'));
        }
        return { ok: false, invalid: true };
    } finally {
        isCustomTransferBusy = false;
        setTransferBtnLoading(null);
    }
}

exportCustomBtn?.addEventListener('click', () => {
    if (isCustomTransferBusy) return;
    if (exportCustomBtn) exportCustomBtn.disabled = true;
    if (importCustomBtn) importCustomBtn.disabled = true;
    exportCustomBackupBundle();
});

importCustomBtn?.addEventListener('click', (e) => {
    if (isCustomTransferBusy) return;
    if (e.isTrusted !== false) watchFilePickerBlocked(importCustomFileInput, importCustomBtn);
    importCustomFileInput?.click();
});

async function handlePickedBackupFile(file) {
    if (!file) return;
    if (isCustomTransferBusy) {
        if (file.isRemoteBackupFile && typeof file.release === 'function') await file.release();
        return;
    }
    const manifest = await peekCustomBackupManifest(file);
    if (!manifest) {
        if (file.isRemoteBackupFile && typeof file.release === 'function') await file.release();
        if (typeof showUploadToast === 'function') {
            showUploadToast(t('importCustomInvalid', 'Invalid or corrupted .spbackup file.'));
        }
        return;
    }
    const presetCount = Array.isArray(manifest.userPresets) ? manifest.userPresets.length : 0;
    const playlistCount = Array.isArray(manifest.state?.playlists) ? manifest.state.playlists.length : 0;
    const countsText = t('confirmImportCounts', '$1 song(s), $2 BG(s), $3 preset(s), $4 playlist(s)')
        .replace('$1', () => String(manifest.songs.length))
        .replace('$2', () => String(manifest.bgs.length))
        .replace('$3', () => String(presetCount))
        .replace('$4', () => String(playlistCount));
    const confirmed = await showDeleteConfirm({
        variant: 'import',
        message: t('confirmImportMsg', 'Merge this backup into your library?'),
        details: [
            {
                heading: t('confirmImportWillHeading', 'Backup contents (merged safely):'),
                tone: 'safe',
                items: [
                    countsText,
                    t('confirmImportMergeRule', 'Exact duplicates are skipped; different files with the same name are saved as _2.'),
                    t('confirmImportPlaylistsRule', 'Existing playlists, presets & hidden items are kept and merged (never replaced).')
                ]
            }
        ],
        optionCheckbox: {
            label: t('confirmImportApplySettings', 'Also overwrite current settings (layout, filters, clock, subtitles)'),
            checked: false
        }
    });
    if (confirmed) {
        try {
            await importCustomBackupBundle(file, { applySettings: getLastConfirmOptionChecked() });
        } finally {
            if (file.isRemoteBackupFile && typeof file.release === 'function') await file.release();
        }
    } else if (file.isRemoteBackupFile && typeof file.release === 'function') {
        await file.release();
    }
}

importCustomFileInput?.addEventListener('change', async (e) => {
    const file = e.target?.files?.[0] || null;
    e.target.value = '';
    await handlePickedBackupFile(file);
});

const manualScrollControllers = [];
function attachManualScrollbar(scrollEl, { barEl, trackEl, thumbEl, watchEl = null, overlay = false } = {}) {
    if (!scrollEl || !barEl || !trackEl || !thumbEl) return null;
    scrollEl.classList.add('manual-scroll-target');
    let isDragging = false;

    const update = () => {
        const visible = scrollEl.offsetParent !== null && scrollEl.clientHeight > 0;
        const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
        if (!visible || maxScroll <= 1) {
            if (barEl.style.display !== 'none') barEl.style.display = 'none';
            if (scrollEl.classList.contains('has-manual-scroll')) {
                scrollEl.classList.remove('has-manual-scroll');
            }
            return;
        }
        if (!scrollEl.classList.contains('has-manual-scroll')) {
            scrollEl.classList.add('has-manual-scroll');
        }
        if (barEl.style.display !== 'flex') barEl.style.display = 'flex';
        if (overlay) {
            barEl.style.top = `${scrollEl.offsetTop + 3}px`;
            barEl.style.height = `${Math.max(24, scrollEl.offsetHeight - 6)}px`;
        }
        const thumbPct = Math.max(18, Math.min(100, (scrollEl.clientHeight / scrollEl.scrollHeight) * 100));
        thumbEl.style.height = `${thumbPct}%`;
        const trackH = trackEl.clientHeight || trackEl.getBoundingClientRect().height;
        const actualThumbH = thumbEl.offsetHeight || thumbEl.getBoundingClientRect().height;
        const effThumbPct = trackH > 0 ? Math.min(100, Math.max(thumbPct, (actualThumbH / trackH) * 100)) : thumbPct;
        const topPct = (scrollEl.scrollTop / maxScroll) * Math.max(0, 100 - effThumbPct);
        thumbEl.style.top = `${topPct}%`;
    };

    const jumpFromPointer = (clientY) => {
        const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
        if (maxScroll <= 0) return;
        const rect = trackEl.getBoundingClientRect();
        const thumbH = thumbEl.getBoundingClientRect().height || rect.height * 0.25;
        const usable = Math.max(1, rect.height - thumbH);
        const ratio = Math.min(1, Math.max(0, (clientY - rect.top - thumbH / 2) / usable));
        scrollEl.scrollTop = Math.round(ratio * maxScroll);
        update();
    };

    trackEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        isDragging = true;
        trackEl.classList.add('is-dragging');
        jumpFromPointer(e.clientY);
    });
    barEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
    });
    window.addEventListener('mousemove', (e) => {
        if (isDragging) jumpFromPointer(e.clientY);
    });
    const stopDrag = () => {
        if (!isDragging) return;
        isDragging = false;
        trackEl.classList.remove('is-dragging');
        const swallowClick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
        };
        window.addEventListener('click', swallowClick, true);
        setTimeout(() => window.removeEventListener('click', swallowClick, true), 120);
    };
    window.addEventListener('mouseup', stopDrag);
    window.addEventListener('blur', stopDrag);

    let rafPending = false;
    const scheduleUpdate = () => {
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
            rafPending = false;
            update();
        });
    };
    scrollEl.addEventListener('scroll', update, { passive: true });
    if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(scheduleUpdate);
        ro.observe(scrollEl);
    }
    if (typeof MutationObserver === 'function') {
        const mo = new MutationObserver(scheduleUpdate);
        mo.observe(scrollEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
        if (watchEl && watchEl !== scrollEl) {
            const wmo = new MutationObserver(scheduleUpdate);
            wmo.observe(watchEl, { attributes: true, attributeFilter: ['style', 'class'] });
        }
    }
    scheduleUpdate();
    const ctrl = { update };
    manualScrollControllers.push(ctrl);
    return ctrl;
}

attachManualScrollbar(document.getElementById('pl-dropdown-list'), {
    barEl: document.getElementById('pl-dropdown-scrollbar'),
    trackEl: document.getElementById('pl-dropdown-scroll-track'),
    thumbEl: document.getElementById('pl-dropdown-scroll-thumb'),
    watchEl: document.getElementById('pl-dropdown-menu')
});
attachManualScrollbar(document.getElementById('preset-custom-options'), {
    barEl: document.getElementById('preset-custom-scrollbar'),
    trackEl: document.getElementById('preset-custom-scroll-track'),
    thumbEl: document.getElementById('preset-custom-scroll-thumb'),
    overlay: true
});
const confirmDetailsScrollbarCtrl = attachManualScrollbar(document.getElementById('confirm-delete-details'), {
    barEl: document.getElementById('confirm-details-scrollbar'),
    trackEl: document.getElementById('confirm-details-scroll-track'),
    thumbEl: document.getElementById('confirm-details-scroll-thumb'),
    watchEl: document.getElementById('confirm-delete-modal')
});
attachManualScrollbar(document.getElementById('restore-items-list'), {
    barEl: document.getElementById('restore-items-scrollbar'),
    trackEl: document.getElementById('restore-items-scroll-track'),
    thumbEl: document.getElementById('restore-items-scroll-thumb'),
    watchEl: document.getElementById('restore-modal')
});
attachManualScrollbar(document.getElementById('add-song-body'), {
    barEl: document.getElementById('add-song-scrollbar'),
    trackEl: document.getElementById('add-song-scroll-track'),
    thumbEl: document.getElementById('add-song-scroll-thumb'),
    watchEl: document.getElementById('add-song-modal')
});
window.addEventListener('resize', () => {
    requestAnimationFrame(() => manualScrollControllers.forEach((c) => c.update()));
});
