/**
 * Lightweight loopback-only static HTTP server with HTTP Range (206) support
 * for audio/video seeking. Zero external dependencies.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile, execFileSync } = require('child_process');

const root = path.resolve(process.argv[2] || process.cwd());
const rawHost = String(process.argv[3] || '127.0.0.1').trim();
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
if (!LOOPBACK_HOSTS.has(rawHost.toLowerCase())) {
    console.error(`Refusing non-loopback host: ${rawHost}`);
    process.exit(1);
}
const host = rawHost;
const rawPort = process.argv[4] !== undefined ? process.argv[4] : '29170';
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`Invalid port: ${rawPort}`);
    process.exit(1);
}
const configPath = path.resolve(__dirname, '..', 'local_config.json');
const SYSTEM_ROOT = process.env.SystemRoot || 'C:\\Windows';
const SCHTASKS_EXE = path.join(SYSTEM_ROOT, 'System32', 'schtasks.exe');
const POWERSHELL_EXE = path.join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const MAX_URL_LENGTH = 2048;
const MAX_CONFIG_BYTES = 65536;
const MAX_CUSTOM_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_API_JSON_BYTES = 2 * 1024 * 1024;
const MAX_KARAOKE_ENTRY_BYTES = 256 * 1024;
const MAX_CONCURRENT_UPLOADS = 2;
const MAX_CUSTOM_SONGS = 1000;
const MAX_CUSTOM_BGS = 1000;
const SERVER_LOG_PATH = path.join(os.tmpdir(), 'songplayer_server_errors.log');
const MAX_SERVER_LOG_BYTES = 128 * 1024;
const SERVER_LOG_TRIM_BYTES = 32 * 1024;
const BENIGN_NET_ERROR_CODES = new Set(['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE']);
let activeUploads = 0;

function sanitizeLogText(val) {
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

function logServerError(scope, err, extra = '') {
    const code = (err && typeof err === 'object' && err.code != null) ? String(err.code).slice(0, 32) : '';
    const msg = sanitizeLogText(err);
    const tail = extra ? ' ' + sanitizeLogText(extra).slice(0, 80) : '';
    const line = `[${new Date().toISOString()}] [server:${String(scope || 'app').slice(0, 32)}]${code ? ` [${code}]` : ''} ${msg}${tail}`;
    console.error(line);
    try {
        if (fs.existsSync(SERVER_LOG_PATH)) {
            const st = fs.statSync(SERVER_LOG_PATH);
            if (st.size >= MAX_SERVER_LOG_BYTES) {
                const fd = fs.openSync(SERVER_LOG_PATH, 'r');
                try {
                    const start = Math.max(0, st.size - SERVER_LOG_TRIM_BYTES);
                    const len = st.size - start;
                    const buf = Buffer.alloc(len);
                    fs.readSync(fd, buf, 0, len, start);
                    fs.writeFileSync(SERVER_LOG_PATH, buf);
                } finally {
                    fs.closeSync(fd);
                }
            }
        }
        fs.appendFileSync(SERVER_LOG_PATH, line + '\n', 'utf8');
    } catch {}
}
const UPLOAD_RULES = Object.freeze({
    bg:       { dir: 'background', exts: new Set(['.webp', '.png', '.jpg', '.jpeg', '.gif', '.avif', '.bmp']), maxBytes: 25 * 1024 * 1024, checkImage: true },
    cover:    { dir: 'cover',      exts: new Set(['.webp', '.png', '.jpg', '.jpeg', '.gif', '.avif', '.bmp']), maxBytes: 25 * 1024 * 1024, checkImage: true },
    audio:    { dir: 'music',      exts: new Set(['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus']), maxBytes: 150 * 1024 * 1024, checkImage: false },
    mv:       { dir: 'mv',         exts: new Set(['.webm', '.mp4', '.mkv']),                                   maxBytes: Number.MAX_SAFE_INTEGER, checkImage: false },
    subtitle: { dir: 'subtitle',   exts: new Set(['.srt', '.lrc', '.ass']),                                    maxBytes: 2 * 1024 * 1024, checkImage: false }
});
const MEDIA_DIRS_EXTS = Object.freeze({
    background: UPLOAD_RULES.bg.exts,
    cover: UPLOAD_RULES.cover.exts,
    music: UPLOAD_RULES.audio.exts,
    mv: UPLOAD_RULES.mv.exts,
    subtitle: UPLOAD_RULES.subtitle.exts
});
const SUB_LANGS_SET = new Set(['ja', 'romaji', 'en', 'ko', 'zh', 'id']);
const PICK_FILTERS = Object.freeze({
    bg:       { filter: 'Images (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.avif;*.bmp)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.avif;*.bmp', exts: UPLOAD_RULES.bg.exts, maxBytes: UPLOAD_RULES.bg.maxBytes },
    cover:    { filter: 'Images (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.avif;*.bmp)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.avif;*.bmp', exts: UPLOAD_RULES.cover.exts, maxBytes: UPLOAD_RULES.cover.maxBytes },
    audio:    { filter: 'Audio (*.mp3;*.flac;*.wav;*.ogg;*.m4a;*.aac;*.opus)|*.mp3;*.flac;*.wav;*.ogg;*.m4a;*.aac;*.opus', exts: UPLOAD_RULES.audio.exts, maxBytes: UPLOAD_RULES.audio.maxBytes },
    mv:       { filter: 'Video (*.webm)|*.webm', exts: UPLOAD_RULES.mv.exts, maxBytes: UPLOAD_RULES.mv.maxBytes },
    subtitle: { filter: 'Subtitles (*.srt;*.lrc;*.ass)|*.srt;*.lrc;*.ass', exts: UPLOAD_RULES.subtitle.exts, maxBytes: UPLOAD_RULES.subtitle.maxBytes },
    backup:   { filter: 'SongPlayer Backup (*.spbackup)|*.spbackup', exts: new Set(['.spbackup']), maxBytes: 32 * 1024 * 1024 * 1024 }
});
const PICK_FILE_PS1 = path.resolve(__dirname, 'pick_file.ps1');
const SAVE_FILE_PS1 = path.resolve(__dirname, 'save_file.ps1');
const MAX_SAVE_BACKUP_BYTES = 32 * 1024 * 1024 * 1024;
const MAX_SAVE_CHUNK_BYTES = 64 * 1024 * 1024;
const MAX_PICKED_SLICE_BYTES = 512 * 1024 * 1024;
const PICKED_TOKEN_TTL_MS = 60000;
const PICKED_BACKUP_TOKEN_TTL_MS = 30 * 60 * 1000;
const SAVE_BACKUP_SESSION_TTL_MS = 10 * 60 * 1000;
const NATIVE_PICKER_COOLDOWN_MS = 1500;
const pickedFilesMap = new Map();
const saveBackupSessions = new Map();
let isNativePickerOpen = false;
let lastNativePickerClosedAt = 0;
function prunePickedFilesMap() {
    const now = Date.now();
    for (const [tok, entry] of pickedFilesMap.entries()) {
        const ttl = (entry && entry.kind === 'backup') ? PICKED_BACKUP_TOKEN_TTL_MS : PICKED_TOKEN_TTL_MS;
        const refTime = (entry && entry.lastAccessedAt) ? entry.lastAccessedAt : (entry ? entry.createdAt : 0);
        if (!entry || now - refTime > ttl) pickedFilesMap.delete(tok);
    }
    while (pickedFilesMap.size > 24) {
        const oldest = pickedFilesMap.keys().next().value;
        if (!oldest) break;
        pickedFilesMap.delete(oldest);
    }
}
function closeAndCleanupSaveSession(sessionId, removeTmp = true) {
    const sess = saveBackupSessions.get(sessionId);
    if (!sess) return;
    saveBackupSessions.delete(sessionId);
    if (typeof sess.fd === 'number') {
        try { fs.closeSync(sess.fd); } catch {}
        sess.fd = null;
    }
    if (removeTmp && sess.tmpPath) {
        try { fs.unlinkSync(sess.tmpPath); } catch {}
    }
}
function pruneSaveBackupSessions() {
    const now = Date.now();
    for (const [id, sess] of saveBackupSessions.entries()) {
        if (!sess || (!sess.writing && now - sess.lastActivityAt > SAVE_BACKUP_SESSION_TTL_MS)) {
            closeAndCleanupSaveSession(id, true);
        }
    }
}
let manifestMutex = Promise.resolve();
function withManifestLock(fn) {
    const run = manifestMutex.then(() => fn(), () => fn());
    manifestMutex = run.catch(() => {});
    return run;
}
function sanitizeMediaFileStem(rawName, fallback = 'item') {
    const ext = path.extname(String(rawName || ''));
    const base = path.basename(String(rawName || ''), ext);
    let stem = base
        .normalize('NFKC')
        .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
        .replace(/\s+/g, ' ')
        .replace(/^[.\s]+|[.\s]+$/g, '')
        .slice(0, 100)
        .replace(/^[.\s]+|[.\s]+$/g, '');
    if (stem && WINDOWS_RESERVED_RE.test(stem)) stem = `_${stem}`;
    return stem || fallback;
}
function stripProtoKeys(obj, depth = 0) {
    if (depth > 32 || !obj || typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) return obj.map((item) => stripProtoKeys(item, depth + 1));
    const out = Object.create(null);
    for (const [k, v] of Object.entries(obj)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        out[k] = (v && typeof v === 'object') ? stripProtoKeys(v, depth + 1) : v;
    }
    return out;
}
function readCustomManifestSync({ strict = false, allowOversized = false } = {}) {
    const empty = { version: 1, songs: [], bgs: [] };
    try {
        const manifestPath = path.join(realRoot, 'custom_manifest.json');
        const st = fs.lstatSync(manifestPath);
        if (st.isSymbolicLink() || !st.isFile() || (!allowOversized && st.size > MAX_CUSTOM_MANIFEST_BYTES)) {
            if (strict) throw new Error('Invalid custom_manifest.json');
            return empty;
        }
        const raw = fs.readFileSync(manifestPath, 'utf8');
        if (!raw || !raw.trim()) return empty;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            if (strict) throw new Error('Malformed custom_manifest.json');
            return empty;
        }
        return {
            version: 1,
            songs: Array.isArray(parsed.songs)
                ? parsed.songs.filter((x) => x && typeof x === 'object' && !Array.isArray(x)).map((x) => stripProtoKeys(x))
                : [],
            bgs: Array.isArray(parsed.bgs)
                ? parsed.bgs.filter((x) => x && typeof x === 'object' && !Array.isArray(x)).map((x) => stripProtoKeys(x))
                : []
        };
    } catch (err) {
        if (strict && !(err && err.code === 'ENOENT')) throw err;
        return empty;
    }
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
function writeJsonAtomicSync(filePath, data, { compact = false, maxBytes = 0 } = {}) {
    const payload = compact ? JSON.stringify(data) : (JSON.stringify(data, null, 2) + '\n');
    if (maxBytes > 0 && Buffer.byteLength(payload, 'utf8') > maxBytes) {
        const err = new Error('Manifest exceeds size limit');
        err.statusCode = 413;
        throw err;
    }
    const base = path.basename(filePath);
    const tmpPath = path.join(path.dirname(filePath), `.${base}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    try {
        fs.writeFileSync(tmpPath, payload, 'utf8');
        renameSyncWithRetry(tmpPath, filePath);
    } catch (err) {
        try { fs.unlinkSync(tmpPath); } catch {}
        throw err;
    }
}
function writeCustomManifestSync(manifest) {
    writeJsonAtomicSync(path.join(realRoot, 'custom_manifest.json'), {
        version: 1,
        songs: Array.isArray(manifest.songs) ? manifest.songs : [],
        bgs: Array.isArray(manifest.bgs) ? manifest.bgs : []
    }, { compact: true, maxBytes: MAX_CUSTOM_MANIFEST_BYTES });
}
const fileHashCache = new Map();
function hashFileSync(absPath) {
    try {
        const st = fs.lstatSync(absPath);
        if (st.isSymbolicLink() || !st.isFile() || st.size <= 0) return null;
        const cached = fileHashCache.get(absPath);
        if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
            return { sha256: cached.sha256, size: cached.size };
        }
        const fd = fs.openSync(absPath, 'r');
        try {
            const hasher = crypto.createHash('sha256');
            const buf = Buffer.allocUnsafe(65536);
            let bytesRead = 0;
            while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
                hasher.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
            }
            const sha256 = hasher.digest('hex');
            if (fileHashCache.size > 2000) fileHashCache.clear();
            fileHashCache.set(absPath, { mtimeMs: st.mtimeMs, size: st.size, sha256 });
            return { sha256, size: st.size };
        } finally {
            fs.closeSync(fd);
        }
    } catch {
        return null;
    }
}
function hashRelMediaSync(relPath, expectedDir = '') {
    if (!isSafeMediaRelPath(relPath, expectedDir)) return null;
    try {
        const abs = path.resolve(realRoot, relPath);
        const real = (fs.realpathSync.native || fs.realpathSync)(abs);
        if (!isPathInsideRoot(real, realRoot, realRootPrefix)) return null;
        return hashFileSync(real);
    } catch {
        return null;
    }
}
function enrichManifestHashesForRead(manifest) {
    const out = {
        version: 1,
        songs: [],
        bgs: []
    };
    for (const b of (manifest && Array.isArray(manifest.bgs)) ? manifest.bgs : []) {
        if (!b || typeof b !== 'object') continue;
        const copy = { ...b };
        if ((!copy.fileSha256 || !copy.fileSize) && typeof copy.bg === 'string') {
            const h = hashRelMediaSync(copy.bg, 'background');
            if (h) {
                copy.fileSha256 = h.sha256;
                copy.fileSize = h.size;
            }
        }
        out.bgs.push(copy);
    }
    for (const s of (manifest && Array.isArray(manifest.songs)) ? manifest.songs : []) {
        if (!s || typeof s !== 'object') continue;
        const copy = { ...s };
        if ((!copy.audioSha256 || !copy.audioSize) && typeof copy.musicFile === 'string') {
            const h = hashRelMediaSync(copy.musicFile, copy.mvAsAudio ? 'mv' : 'music');
            if (h) {
                copy.audioSha256 = h.sha256;
                copy.audioSize = h.size;
            }
        }
        if (!copy.coverSha256 && typeof copy.coverImage === 'string' && copy.coverImage) {
            const h = hashRelMediaSync(copy.coverImage, 'cover');
            if (h) copy.coverSha256 = h.sha256;
        }
        if (!copy.mvSha256 && !copy.mvAsAudio && typeof copy.mv === 'string' && copy.mv) {
            const h = hashRelMediaSync(copy.mv, 'mv');
            if (h) copy.mvSha256 = h.sha256;
        }
        out.songs.push(copy);
    }
    return out;
}
let cachedBundledPaths = null;
function loadBundledProtectedPathsSync() {
    if (cachedBundledPaths) return cachedBundledPaths;
    const set = new Set();
    let failed = false;
    const addPath = (p) => {
        if (typeof p === 'string' && p.trim()) set.add(p.trim().replace(/\\/g, '/').toLowerCase());
    };
    try {
        const dataPath = path.join(realRoot, 'data.json');
        if (fs.existsSync(dataPath)) {
            const songs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
            if (Array.isArray(songs)) {
                for (const s of songs) {
                    if (!s || typeof s !== 'object') continue;
                    addPath(s.musicFile);
                    addPath(s.coverImage);
                    addPath(s.mv);
                    addPath(s.genericSubtitle);
                    if (s.subtitle && typeof s.subtitle === 'object') {
                        Object.values(s.subtitle).forEach(addPath);
                    }
                }
            }
        }
    } catch { failed = true; }
    try {
        const bgPath = path.join(realRoot, 'bg_manifest.json');
        if (fs.existsSync(bgPath)) {
            const bgs = JSON.parse(fs.readFileSync(bgPath, 'utf8'));
            if (Array.isArray(bgs)) {
                for (const b of bgs) {
                    if (!b || typeof b !== 'object') continue;
                    addPath(b.bg);
                    addPath(b.thumb);
                    if (b.sprite && typeof b.sprite === 'object') addPath(b.sprite.url);
                }
            }
        }
    } catch { failed = true; }
    if (failed) return null;
    cachedBundledPaths = set;
    return set;
}
function isSafeMediaRelPath(relPath, expectedDir = '') {
    if (typeof relPath !== 'string' || !relPath || relPath.includes('\\')) return false;
    const parts = relPath.split('/');
    if (parts.length !== 2) return false;
    const [dir, file] = parts;
    if (!Object.prototype.hasOwnProperty.call(MEDIA_DIRS_EXTS, dir)) return false;
    if (expectedDir && dir !== expectedDir) return false;
    if (!file || file.length > 140 || file === '.' || file === '..') return false;
    if (file.startsWith('.') || file.endsWith('.') || file.endsWith(' ')) return false;
    if (/[\u0000-\u001f\\/:*?"<>|]/.test(file) || WINDOWS_RESERVED_RE.test(file)) return false;
    const ext = path.extname(file).toLowerCase();
    if (!MEDIA_DIRS_EXTS[dir].has(ext)) return false;
    if (isBlockedRelativePath(relPath)) return false;
    const resolved = path.resolve(realRoot, relPath);
    return isPathInsideRoot(resolved, realRoot, realRootPrefix);
}
function isSafeOwnedCustomPath(relPath) {
    const protectedSet = loadBundledProtectedPathsSync();
    if (!protectedSet) return false;
    return isSafeMediaRelPath(relPath) && !protectedSet.has(relPath.toLowerCase());
}
function isPathReferencedInManifest(relPath, manifest) {
    const target = relPath.replace(/\\/g, '/').toLowerCase();
    for (const b of (manifest && manifest.bgs) || []) {
        if (!b || typeof b !== 'object') continue;
        if (typeof b.bg === 'string' && b.bg.replace(/\\/g, '/').toLowerCase() === target) return true;
        if (typeof b.thumb === 'string' && b.thumb.replace(/\\/g, '/').toLowerCase() === target) return true;
    }
    for (const s of (manifest && manifest.songs) || []) {
        if (!s || typeof s !== 'object') continue;
        if (typeof s.musicFile === 'string' && s.musicFile.replace(/\\/g, '/').toLowerCase() === target) return true;
        if (typeof s.coverImage === 'string' && s.coverImage.replace(/\\/g, '/').toLowerCase() === target) return true;
        if (typeof s.mv === 'string' && s.mv.replace(/\\/g, '/').toLowerCase() === target) return true;
        if (s.subtitle && typeof s.subtitle === 'object') {
            for (const subPath of Object.values(s.subtitle)) {
                if (typeof subPath === 'string' && subPath.replace(/\\/g, '/').toLowerCase() === target) return true;
            }
        }
    }
    return false;
}
function isPathReferencedInAllManifests(relPath, customManifest) {
    if (isPathReferencedInManifest(relPath, customManifest)) return true;
    cachedBundledPaths = null;
    const protectedSet = loadBundledProtectedPathsSync();
    if (!protectedSet) return true;
    return protectedSet.has(relPath.replace(/\\/g, '/').toLowerCase());
}
function safeUnlinkMediaPaths(paths, customManifest) {
    for (const p of paths || []) {
        if (!isSafeMediaRelPath(p)) continue;
        if (isPathReferencedInAllManifests(p, customManifest)) continue;
        try {
            const abs = path.resolve(realRoot, p);
            const real = (fs.realpathSync.native || fs.realpathSync)(abs);
            if (!isPathInsideRoot(real, realRoot, realRootPrefix)) continue;
            const st = fs.lstatSync(abs);
            if (!st.isSymbolicLink() && st.isFile()) {
                fs.unlinkSync(abs);
                fileHashCache.delete(real);
            }
        } catch {}
    }
}
function findMatchingFileInDirSync(realTargetDir, dirName, desiredStem, ext, targetSha256, targetSize, manifest) {
    const checkCandidate = (fileName) => {
        const candidatePath = path.join(realTargetDir, fileName);
        if (!isPathInsideRoot(candidatePath, realTargetDir, realTargetDir.endsWith(path.sep) ? realTargetDir : realTargetDir + path.sep)) {
            return { exists: true, matches: false, candidatePath };
        }
        try {
            const st = fs.lstatSync(candidatePath);
            if (st.isSymbolicLink() || !st.isFile()) return { exists: true, matches: false, candidatePath };
            if (st.size === targetSize) {
                const h = hashFileSync(candidatePath);
                if (h && h.sha256 === targetSha256) {
                    return { exists: true, matches: true, relPath: `${dirName}/${fileName}`, candidatePath };
                }
            }
            return { exists: true, matches: false, candidatePath };
        } catch (err) {
            if (err && err.code === 'ENOENT') return { exists: false, matches: false, candidatePath };
            return { exists: true, matches: false, candidatePath };
        }
    };

    const refPaths = new Set();
    for (const b of (manifest && manifest.bgs) || []) {
        if (b && typeof b.bg === 'string' && b.bg.startsWith(`${dirName}/`)) refPaths.add(b.bg);
    }
    for (const s of (manifest && manifest.songs) || []) {
        if (!s) continue;
        if (typeof s.musicFile === 'string' && s.musicFile.startsWith(`${dirName}/`)) refPaths.add(s.musicFile);
        if (typeof s.coverImage === 'string' && s.coverImage.startsWith(`${dirName}/`)) refPaths.add(s.coverImage);
        if (typeof s.mv === 'string' && s.mv.startsWith(`${dirName}/`)) refPaths.add(s.mv);
        if (s.subtitle && typeof s.subtitle === 'object') {
            for (const subPath of Object.values(s.subtitle)) {
                if (typeof subPath === 'string' && subPath.startsWith(`${dirName}/`)) refPaths.add(subPath);
            }
        }
    }
    const bundledProtected = loadBundledProtectedPathsSync();
    if (bundledProtected) {
        for (const bp of bundledProtected) {
            if (bp.startsWith(`${dirName}/`)) refPaths.add(bp);
        }
    }

    const stemBase = desiredStem.slice(0, Math.max(1, 120 - ext.length));
    let firstFreeName = '';
    let firstFreePath = '';
    for (let n = 1; n <= 9999; n++) {
        const name = n === 1 ? `${stemBase}${ext}` : `${stemBase}_${n}${ext}`;
        const candidateRel = `${dirName}/${name}`;
        const res = checkCandidate(name);
        if (res.matches && bundledProtected && !bundledProtected.has(candidateRel.toLowerCase())) {
            return { deduplicated: true, relPath: res.relPath };
        }
        if (!res.exists) {
            firstFreeName = name;
            firstFreePath = res.candidatePath;
            break;
        }
    }
    for (const rp of refPaths) {
        if (typeof rp !== 'string' || path.extname(rp).toLowerCase() !== ext || !isSafeMediaRelPath(rp, dirName)) continue;
        if (!bundledProtected || bundledProtected.has(rp.replace(/\\/g, '/').toLowerCase())) continue;
        const h = hashRelMediaSync(rp, dirName);
        if (h && h.size === targetSize && h.sha256 === targetSha256) {
            return { deduplicated: true, relPath: rp };
        }
    }
    try {
        for (const entryName of fs.readdirSync(realTargetDir)) {
            if (!entryName || entryName.startsWith('.')) continue;
            if (path.extname(entryName).toLowerCase() !== ext) continue;
            const candidateRel = `${dirName}/${entryName}`;
            if (!isSafeMediaRelPath(candidateRel, dirName)) continue;
            if (!bundledProtected || bundledProtected.has(candidateRel.toLowerCase())) continue;
            const full = path.join(realTargetDir, entryName);
            const st = fs.lstatSync(full);
            if (st.isSymbolicLink() || !st.isFile() || st.size !== targetSize) continue;
            const h = hashFileSync(full);
            if (h && h.sha256 === targetSha256) {
                return { deduplicated: true, relPath: candidateRel };
            }
        }
    } catch {}
    if (!firstFreeName) {
        firstFreeName = `${stemBase}_${crypto.randomBytes(4).toString('hex')}${ext}`;
        firstFreePath = path.join(realTargetDir, firstFreeName);
    }
    return { deduplicated: false, targetName: firstFreeName, targetPath: firstFreePath, relPath: `${dirName}/${firstFreeName}` };
}
function isSafeRasterHeader(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 2) return false;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
        buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A) return true;
    // JPEG: FF D8 FF
    if (buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return true;
    // GIF: GIF87a / GIF89a
    if (buf.length >= 6) {
        const g = buf.toString('ascii', 0, 6);
        if (g === 'GIF87a' || g === 'GIF89a') return true;
    }
    // WebP: RIFF....WEBP
    if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return true;
    // BMP: BM
    if (buf[0] === 0x42 && buf[1] === 0x4D) return true;
    // AVIF: ISO BMFF ....ftyp(avif|avis|mif1|msf1)
    if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
        const brandWindow = buf.toString('ascii', 8, Math.min(buf.length, 32));
        if (/(?:avif|avis|mif1|msf1)/.test(brandWindow)) return true;
    }
    return false;
}
const API_TOKEN = crypto.randomBytes(32).toString('hex');
const API_TOKEN_BUF = Buffer.from(API_TOKEN, 'utf8');
const BRIDGE_TOKEN = crypto.randomBytes(32).toString('hex');
const BRIDGE_TOKEN_BUF = Buffer.from(BRIDGE_TOKEN, 'utf8');
function hasValidApiToken(req) {
    const raw = String(req.headers['x-songplayer-token'] || '').trim();
    if (!raw || raw.length !== API_TOKEN.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(raw, 'utf8'), API_TOKEN_BUF);
    } catch {
        return false;
    }
}
function hasValidBridgeToken(req) {
    const raw = String(req.headers['x-songplayer-token'] || '').trim();
    if (!raw || raw.length !== BRIDGE_TOKEN.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(raw, 'utf8'), BRIDGE_TOKEN_BUF);
    } catch {
        return false;
    }
}
function isAllowedBridgeOrigin(req, reqPath = '') {
    if (!reqPath.startsWith('/api/local/')) return false;
    const origin = req.headers.origin !== undefined ? String(req.headers.origin).trim().toLowerCase() : '';
    const secFetch = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    if (origin !== 'null' && origin !== 'file://') return false;
    if (!secFetch || secFetch === 'none') {
        return req.method === 'OPTIONS' || hasValidBridgeToken(req) || hasValidApiToken(req);
    }
    if (secFetch === 'cross-site') {
        if (req.method === 'OPTIONS') {
            const acrh = String(req.headers['access-control-request-headers'] || '').toLowerCase();
            return acrh.includes('x-songplayer-token');
        }
        return hasValidBridgeToken(req) || hasValidApiToken(req);
    }
    return false;
}
function getBridgeCorsHeaders(req, reqPath = '') {
    if (isAllowedBridgeOrigin(req, reqPath)) {
        const origin = String(req.headers.origin || '').trim().toLowerCase();
        return {
            'Access-Control-Allow-Origin': origin === 'file://' ? 'file://' : 'null',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'X-SongPlayer-Request, X-SongPlayer-Token, Content-Type',
            'Vary': 'Origin'
        };
    }
    return {};
}
function sendApiError(res, status, reason = '', closeSocketReq = null, extraHeaders = null) {
    if (res.destroyed || res.writableEnded) return;
    const base = status === 413 ? { ...SECURITY_HEADERS, Connection: 'close' } : { ...SECURITY_HEADERS };
    const headers = extraHeaders ? { ...base, ...extraHeaders } : base;
    let body = undefined;
    if (reason) {
        body = JSON.stringify({ ok: false, error: reason });
        headers['Content-Type'] = 'application/json; charset=utf-8';
        headers['Cache-Control'] = 'no-store';
        headers['X-SongPlayer-Server'] = '1';
        headers['X-SongPlayer-Disk-Api'] = '1';
        headers['Content-Length'] = Buffer.byteLength(body);
    }
    res.writeHead(status, headers);
    res.end(body, () => {
        if (status === 413 && closeSocketReq) {
            try { closeSocketReq.destroy(); } catch {}
        }
    });
}
function verifyApiCsrf(req, res, reqPath = '') {
    const cors = getBridgeCorsHeaders(req, reqPath);
    if (String(req.headers['x-songplayer-request'] || '') !== '1') {
        sendApiError(res, 403, 'csrf_header', null, cors);
        return false;
    }
    const secFetch = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    if (secFetch && secFetch !== 'same-origin' && secFetch !== 'none' && !isAllowedBridgeOrigin(req, reqPath)) {
        sendApiError(res, 403, 'csrf_sec_fetch', null, cors);
        return false;
    }
    const reqOrigin = req.headers.origin !== undefined ? String(req.headers.origin).trim().toLowerCase() : '';
    const hasValidToken = hasValidApiToken(req) || (reqPath.startsWith('/api/local/') && hasValidBridgeToken(req));
    if (!ALLOWED_ORIGINS.has(reqOrigin)) {
        if (reqOrigin === '' || reqOrigin === 'null' || (reqOrigin === 'file://' && isAllowedBridgeOrigin(req, reqPath))) {
            if (!hasValidToken) {
                sendApiError(res, 403, reqOrigin === '' ? 'csrf_no_origin_no_token' : 'csrf_null_origin_no_token', null, cors);
                return false;
            }
        } else {
            sendApiError(res, 403, 'csrf_origin', null, cors);
            return false;
        }
    }
    return true;
}
function sendJson(res, status, obj, extraHeaders = null) {
    if (res.destroyed || res.writableEnded) return;
    const body = JSON.stringify(obj);
    res.writeHead(status, {
        ...SECURITY_HEADERS,
        ...(extraHeaders || {}),
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-SongPlayer-Server': '1',
        'X-SongPlayer-Disk-Api': '1',
        'Content-Length': Buffer.byteLength(body)
    });
    res.end(body);
}
function readJsonBody(req, maxBytes) {
    return new Promise((resolve, reject) => {
        const cl = Number(req.headers['content-length'] || 0);
        if (Number.isFinite(cl) && cl > maxBytes) {
            const err = new Error('TOO_LARGE');
            err.statusCode = 413;
            return reject(err);
        }
        const chunks = [];
        let total = 0;
        let done = false;
        req.on('data', (chunk) => {
            if (done) return;
            total += chunk.length;
            if (total > maxBytes) {
                done = true;
                const err = new Error('TOO_LARGE');
                err.statusCode = 413;
                req.pause();
                return reject(err);
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (done) return;
            done = true;
            try {
                const text = Buffer.concat(chunks).toString('utf8');
                const parsed = JSON.parse(text);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    const err = new Error('BAD_JSON');
                    err.statusCode = 400;
                    return reject(err);
                }
                resolve(stripProtoKeys(parsed));
            } catch {
                const err = new Error('BAD_JSON');
                err.statusCode = 400;
                reject(err);
            }
        });
        req.on('aborted', () => {
            if (done) return;
            done = true;
            const err = new Error('ABORTED');
            err.statusCode = 499;
            reject(err);
        });
        req.on('close', () => {
            if (!req.complete && !done) {
                done = true;
                const err = new Error('ABORTED');
                err.statusCode = 499;
                reject(err);
            }
        });
        req.on('error', (err) => {
            if (done) return;
            done = true;
            reject(err);
        });
    });
}
function verifyUploadedFileExists(relPath, expectedDir) {
    if (!isSafeOwnedCustomPath(relPath) || !relPath.startsWith(expectedDir + '/')) return false;
    try {
        const abs = path.resolve(realRoot, relPath);
        const st = fs.lstatSync(abs);
        if (st.isSymbolicLink() || !st.isFile() || st.size <= 0) return false;
        const resolved = (fs.realpathSync.native || fs.realpathSync)(abs);
        return isPathInsideRoot(resolved, realRoot, realRootPrefix);
    } catch {
        return false;
    }
}
function handleCustomApiRequest(req, res, reqPath, rawQuery) {
    const corsHeaders = getBridgeCorsHeaders(req, reqPath);
    if (req.method === 'OPTIONS' && reqPath.startsWith('/api/local/')) {
        const reqOrigin = req.headers.origin !== undefined ? String(req.headers.origin).trim().toLowerCase() : '';
        const secFetch = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
        if (isAllowedBridgeOrigin(req, reqPath) || ((ALLOWED_ORIGINS.has(reqOrigin) || reqOrigin === '') && (!secFetch || secFetch === 'same-origin' || secFetch === 'none'))) {
            res.writeHead(204, { ...SECURITY_HEADERS, ...corsHeaders, 'Cache-Control': 'no-store' });
            return res.end();
        }
        return sendApiError(res, 403, 'csrf_preflight');
    }
    if (reqPath === '/api/local/bridge-hello') {
        if (req.method !== 'GET') {
            res.writeHead(405, { ...SECURITY_HEADERS, ...corsHeaders, Allow: 'GET' });
            return res.end();
        }
        const secFetch = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
        if (secFetch && secFetch !== 'same-origin' && secFetch !== 'none' && !isAllowedBridgeOrigin(req, reqPath)) {
            return sendApiError(res, 403, 'csrf_sec_fetch');
        }
        const reqOrigin = req.headers.origin !== undefined ? String(req.headers.origin).trim().toLowerCase() : '';
        const isSameOrigin = ALLOWED_ORIGINS.has(reqOrigin) || (reqOrigin === '' && (!secFetch || secFetch === 'same-origin' || secFetch === 'none'));
        if (!isSameOrigin && !isAllowedBridgeOrigin(req, reqPath)) {
            return sendApiError(res, 403, 'csrf_origin');
        }
        if (!isSameOrigin && !hasValidBridgeToken(req) && !hasValidApiToken(req)) {
            return sendApiError(res, 403, 'bridge_token_required');
        }
        return sendJson(res, 200, { ok: true, bridge: true }, corsHeaders);
    }
    if (!verifyApiCsrf(req, res, reqPath)) return;
    const params = new URLSearchParams(rawQuery || '');
    const failEmpty = (status, reason = '') => sendApiError(res, status, reason, req, corsHeaders);

    if (reqPath === '/api/local/pick-file') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, ...corsHeaders, Allow: 'POST' });
            return res.end();
        }
        if (process.platform !== 'win32') return failEmpty(501, 'unsupported_platform');
        const kind = String(params.get('kind') || '').trim().toLowerCase();
        const rule = Object.prototype.hasOwnProperty.call(PICK_FILTERS, kind) ? PICK_FILTERS[kind] : null;
        if (!rule) return failEmpty(400, 'invalid_kind');
        if (isNativePickerOpen) return failEmpty(409, 'picker_already_open');
        if (lastNativePickerClosedAt && (Date.now() - lastNativePickerClosedAt) < NATIVE_PICKER_COOLDOWN_MS) {
            return failEmpty(429, 'picker_cooldown');
        }
        const multiple = params.get('multiple') === '1';
        isNativePickerOpen = true;
        execFile(POWERSHELL_EXE, [
            '-NoProfile',
            '-NonInteractive',
            '-STA',
            '-File', PICK_FILE_PS1,
            '-Filter', rule.filter,
            '-Multiple', multiple ? '1' : '0'
        ], {
            windowsHide: false,
            timeout: 300000,
            maxBuffer: 1024 * 1024
        }, (err, stdout) => {
            isNativePickerOpen = false;
            lastNativePickerClosedAt = Date.now();
            if (err) {
                logServerError('local.pick_file', err);
                return failEmpty(500, 'picker_failed');
            }
            const raw = String(stdout || '').trim();
            if (!raw) return sendJson(res, 200, { ok: true, cancelled: true, files: [] }, corsHeaders);
            let selected = [];
            try {
                const parsed = JSON.parse(raw);
                selected = Array.isArray(parsed) ? parsed : (typeof parsed === 'string' ? [parsed] : []);
            } catch {
                return failEmpty(500, 'picker_parse_error');
            }
            prunePickedFilesMap();
            const outFiles = [];
            for (const fp of selected.slice(0, multiple ? 20 : 1)) {
                if (typeof fp !== 'string' || !fp.trim()) continue;
                try {
                    const st = fs.lstatSync(fp);
                    if (st.isSymbolicLink() || !st.isFile() || st.size <= 0 || st.size > rule.maxBytes) continue;
                    const ext = path.extname(fp).toLowerCase();
                    if (!rule.exts.has(ext)) continue;
                    const tok = crypto.randomBytes(24).toString('hex');
                    const name = path.basename(fp);
                    const mime = MIME_TYPES[ext] || 'application/octet-stream';
                    pickedFilesMap.set(tok, { filePath: fp, name, size: st.size, mime, kind, createdAt: Date.now(), lastAccessedAt: Date.now() });
                    outFiles.push({ token: tok, name, size: st.size, mime });
                } catch {}
            }
            return sendJson(res, 200, { ok: true, cancelled: outFiles.length === 0, files: outFiles }, corsHeaders);
        });
        return;
    }

    if (reqPath === '/api/local/picked/release') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, ...corsHeaders, Allow: 'POST' });
            return res.end();
        }
        const tok = String(params.get('token') || '').trim();
        if (!/^[a-f0-9]{48}$/.test(tok)) return failEmpty(400, 'invalid_token');
        pickedFilesMap.delete(tok);
        return sendJson(res, 200, { ok: true }, corsHeaders);
    }

    if (reqPath === '/api/local/picked') {
        if (req.method !== 'GET') {
            res.writeHead(405, { ...SECURITY_HEADERS, ...corsHeaders, Allow: 'GET' });
            return res.end();
        }
        const tok = String(params.get('token') || '').trim();
        if (!/^[a-f0-9]{48}$/.test(tok)) return failEmpty(400, 'invalid_token');
        prunePickedFilesMap();
        const entry = pickedFilesMap.get(tok);
        if (!entry) return failEmpty(404, 'token_not_found');
        const hasQuerySlice = params.has('start') || params.has('end');
        const rangeHeader = String(req.headers.range || '').trim();
        const isSliceReq = hasQuerySlice || Boolean(rangeHeader);
        if (!isSliceReq || entry.kind !== 'backup') {
            pickedFilesMap.delete(tok);
        } else {
            entry.lastAccessedAt = Date.now();
        }
        try {
            const st = fs.lstatSync(entry.filePath);
            if (st.isSymbolicLink() || !st.isFile() || st.size !== entry.size) {
                pickedFilesMap.delete(tok);
                return failEmpty(404, 'file_unavailable');
            }
            if (isSliceReq) {
                let start = 0;
                let endInclusive = st.size - 1;
                if (hasQuerySlice) {
                    start = Number(params.get('start') || 0);
                    const endExclusive = Number(params.get('end') || st.size);
                    if (!Number.isInteger(start) || !Number.isInteger(endExclusive) || start < 0 || endExclusive <= start || endExclusive > st.size) {
                        return failEmpty(416, 'invalid_range');
                    }
                    endInclusive = endExclusive - 1;
                } else {
                    const m = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader);
                    if (!m) return failEmpty(416, 'invalid_range');
                    start = Number(m[1]);
                    endInclusive = m[2] ? Number(m[2]) : (st.size - 1);
                    if (!Number.isInteger(start) || !Number.isInteger(endInclusive) || start < 0 || endInclusive < start || endInclusive >= st.size) {
                        return failEmpty(416, 'invalid_range');
                    }
                }
                const sliceLen = (endInclusive - start) + 1;
                const pipePickedReadStream = (rangeOpts) => {
                    const rs = rangeOpts ? fs.createReadStream(entry.filePath, rangeOpts) : fs.createReadStream(entry.filePath);
                    const destroyStream = () => { if (!rs.destroyed) { try { rs.destroy(); } catch {} } };
                    res.on('close', destroyStream);
                    res.on('error', destroyStream);
                    rs.on('error', () => { try { res.destroy(); } catch {} });
                    return rs.pipe(res);
                };
                if (sliceLen > MAX_PICKED_SLICE_BYTES) return failEmpty(413, 'slice_too_large');
                res.writeHead(206, {
                    ...SECURITY_HEADERS,
                    ...corsHeaders,
                    'Content-Type': entry.mime,
                    'Content-Length': sliceLen,
                    'Content-Range': `bytes ${start}-${endInclusive}/${st.size}`,
                    'Accept-Ranges': 'bytes',
                    'Cache-Control': 'no-store',
                    'X-SongPlayer-Server': '1',
                    'X-SongPlayer-Disk-Api': '1'
                });
                return pipePickedReadStream({ start, end: endInclusive });
            }
            res.writeHead(200, {
                ...SECURITY_HEADERS,
                ...corsHeaders,
                'Content-Type': entry.mime,
                'Content-Length': st.size,
                'Accept-Ranges': 'bytes',
                'Cache-Control': 'no-store',
                'X-SongPlayer-Server': '1',
                'X-SongPlayer-Disk-Api': '1'
            });
            const rs = fs.createReadStream(entry.filePath);
            const destroyStream = () => { if (!rs.destroyed) { try { rs.destroy(); } catch {} } };
            res.on('close', destroyStream);
            res.on('error', destroyStream);
            rs.on('error', () => { try { res.destroy(); } catch {} });
            return rs.pipe(res);
        } catch {
            pickedFilesMap.delete(tok);
            return failEmpty(404, 'file_unavailable');
        }
    }

    if (reqPath === '/api/local/save-backup/begin') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, ...corsHeaders, Allow: 'POST' });
            return res.end();
        }
        if (process.platform !== 'win32') return failEmpty(501, 'unsupported_platform');
        pruneSaveBackupSessions();
        if (saveBackupSessions.size >= 2) return failEmpty(429, 'too_many_save_sessions');
        if (isNativePickerOpen) return failEmpty(409, 'picker_already_open');
        if (lastNativePickerClosedAt && (Date.now() - lastNativePickerClosedAt) < NATIVE_PICKER_COOLDOWN_MS) {
            return failEmpty(429, 'picker_cooldown');
        }
        const rawName = String(params.get('name') || 'songplayer-custom-backup.spbackup').trim();
        const safeStem = sanitizeMediaFileStem(rawName.replace(/\.spbackup$/i, ''), 'songplayer-custom-backup');
        const defaultName = `${safeStem}.spbackup`;
        const downloadsDir = path.join(os.homedir(), 'Downloads');
        isNativePickerOpen = true;
        execFile(POWERSHELL_EXE, [
            '-NoProfile',
            '-NonInteractive',
            '-STA',
            '-File', SAVE_FILE_PS1,
            '-DefaultName', defaultName,
            '-InitialDir', downloadsDir
        ], {
            windowsHide: false,
            timeout: 300000,
            maxBuffer: 256 * 1024
        }, (err, stdout) => {
            isNativePickerOpen = false;
            lastNativePickerClosedAt = Date.now();
            if (err) {
                logServerError('local.save_backup_begin', err);
                return failEmpty(500, 'save_dialog_failed');
            }
            const raw = String(stdout || '').trim();
            if (!raw) return sendJson(res, 200, { ok: true, cancelled: true }, corsHeaders);
            let destPath = '';
            try {
                const parsed = JSON.parse(raw);
                destPath = typeof parsed === 'string' ? parsed.trim() : '';
            } catch {
                return failEmpty(500, 'save_parse_error');
            }
            if (!destPath) return sendJson(res, 200, { ok: true, cancelled: true }, corsHeaders);
            if (!destPath.toLowerCase().endsWith('.spbackup')) destPath += '.spbackup';
            try {
                if (fs.existsSync(destPath) && fs.lstatSync(destPath).isSymbolicLink()) {
                    return failEmpty(400, 'invalid_destination');
                }
                const tmpPath = `${destPath}.tmp.${crypto.randomBytes(6).toString('hex')}`;
                const fd = fs.openSync(tmpPath, 'w');
                const sessionId = crypto.randomBytes(24).toString('hex');
                saveBackupSessions.set(sessionId, {
                    id: sessionId,
                    destPath,
                    tmpPath,
                    fd,
                    bytesWritten: 0,
                    headerBuf: Buffer.alloc(0),
                    writing: false,
                    lastActivityAt: Date.now()
                });
                return sendJson(res, 200, {
                    ok: true,
                    cancelled: false,
                    sessionId,
                    filename: path.basename(destPath),
                    path: destPath
                }, corsHeaders);
            } catch {
                return failEmpty(500, 'save_begin_failed');
            }
        });
        return;
    }

    if (reqPath === '/api/local/save-backup/chunk') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, ...corsHeaders, Allow: 'POST' });
            return res.end();
        }
        pruneSaveBackupSessions();
        const sessionId = String(params.get('id') || '').trim();
        if (!/^[a-f0-9]{48}$/.test(sessionId)) return failEmpty(400, 'invalid_session');
        const sess = saveBackupSessions.get(sessionId);
        if (!sess || typeof sess.fd !== 'number') return failEmpty(404, 'session_not_found');
        if (sess.writing) return failEmpty(409, 'session_busy');
        const cl = Number(req.headers['content-length'] || 0);
        if (Number.isFinite(cl) && cl > MAX_SAVE_CHUNK_BYTES) return failEmpty(413, 'chunk_too_large');
        sess.writing = true;
        sess.lastActivityAt = Date.now();
        let chunkBytes = 0;
        let aborted = false;
        const failChunk = (status, reason, destroySession = false) => {
            if (aborted) return;
            aborted = true;
            sess.writing = false;
            if (destroySession) closeAndCleanupSaveSession(sessionId, true);
            return failEmpty(status, reason);
        };
        req.on('aborted', () => {
            if (aborted) return;
            aborted = true;
            sess.writing = false;
            closeAndCleanupSaveSession(sessionId, true);
        });
        req.on('error', () => failChunk(500, 'chunk_stream_error', true));
        req.on('data', (buf) => {
            if (aborted) return;
            chunkBytes += buf.length;
            if (chunkBytes > MAX_SAVE_CHUNK_BYTES) return failChunk(413, 'chunk_too_large', false);
            if (sess.bytesWritten + buf.length > MAX_SAVE_BACKUP_BYTES) return failChunk(413, 'too_large', true);
            if (sess.headerBuf.length < 8) {
                sess.headerBuf = Buffer.concat([sess.headerBuf, buf.subarray(0, 8 - sess.headerBuf.length)]);
                if (sess.headerBuf.length === 8 && sess.headerBuf.toString('ascii', 0, 8) !== 'SPBK0001') {
                    return failChunk(400, 'invalid_backup_header', true);
                }
            }
            try {
                fs.writeSync(sess.fd, buf, 0, buf.length);
                sess.bytesWritten += buf.length;
                sess.lastActivityAt = Date.now();
            } catch {
                return failChunk(500, 'chunk_write_failed', true);
            }
        });
        req.on('end', () => {
            if (aborted) return;
            sess.writing = false;
            sess.lastActivityAt = Date.now();
            return sendJson(res, 200, { ok: true, bytesWritten: sess.bytesWritten }, corsHeaders);
        });
        return;
    }

    if (reqPath === '/api/local/save-backup/finish') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, ...corsHeaders, Allow: 'POST' });
            return res.end();
        }
        const sessionId = String(params.get('id') || '').trim();
        if (!/^[a-f0-9]{48}$/.test(sessionId)) return failEmpty(400, 'invalid_session');
        const sess = saveBackupSessions.get(sessionId);
        if (!sess || typeof sess.fd !== 'number') return failEmpty(404, 'session_not_found');
        if (sess.writing) return failEmpty(409, 'session_busy');
        if (sess.bytesWritten < 12 || sess.headerBuf.toString('ascii', 0, 8) !== 'SPBK0001') {
            closeAndCleanupSaveSession(sessionId, true);
            return failEmpty(400, 'invalid_backup_header');
        }
        const { destPath, tmpPath, bytesWritten } = sess;
        closeAndCleanupSaveSession(sessionId, false);
        try {
            if (fs.existsSync(destPath)) {
                if (fs.lstatSync(destPath).isSymbolicLink()) {
                    try { fs.unlinkSync(tmpPath); } catch {}
                    return failEmpty(400, 'invalid_destination');
                }
            }
            renameSyncWithRetry(tmpPath, destPath);
            return sendJson(res, 200, {
                ok: true,
                filename: path.basename(destPath),
                path: destPath,
                size: bytesWritten
            }, corsHeaders);
        } catch {
            try { fs.unlinkSync(tmpPath); } catch {}
            return failEmpty(500, 'save_finish_failed');
        }
    }

    if (reqPath === '/api/local/save-backup/abort') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, ...corsHeaders, Allow: 'POST' });
            return res.end();
        }
        const sessionId = String(params.get('id') || '').trim();
        if (!/^[a-f0-9]{48}$/.test(sessionId)) return failEmpty(400, 'invalid_session');
        closeAndCleanupSaveSession(sessionId, true);
        return sendJson(res, 200, { ok: true }, corsHeaders);
    }

    if (reqPath === '/api/local/save-backup') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, ...corsHeaders, Allow: 'POST' });
            return res.end();
        }
        if (process.platform !== 'win32') return failEmpty(501, 'unsupported_platform');
        if (isNativePickerOpen) return failEmpty(409, 'picker_already_open');
        if (lastNativePickerClosedAt && (Date.now() - lastNativePickerClosedAt) < NATIVE_PICKER_COOLDOWN_MS) {
            return failEmpty(429, 'picker_cooldown');
        }
        const cl = Number(req.headers['content-length'] || 0);
        if (Number.isFinite(cl) && cl > MAX_SAVE_BACKUP_BYTES) return failEmpty(413, 'too_large');
        const rawName = String(params.get('name') || 'songplayer-custom-backup.spbackup').trim();
        const safeStem = sanitizeMediaFileStem(rawName.replace(/\.spbackup$/i, ''), 'songplayer-custom-backup');
        const defaultName = `${safeStem}.spbackup`;
        const tmpPath = path.join(os.tmpdir(), `.spbk-save-${crypto.randomBytes(8).toString('hex')}.tmp`);
        const cleanupTmp = () => { try { fs.unlinkSync(tmpPath); } catch {} };
        const ws = fs.createWriteStream(tmpPath);
        let received = 0;
        let headBuf = Buffer.alloc(0);
        let aborted = false;
        isNativePickerOpen = true;

        const failSave = (status, reason) => {
            if (aborted) return;
            aborted = true;
            isNativePickerOpen = false;
            lastNativePickerClosedAt = Date.now();
            try { ws.destroy(); } catch {}
            cleanupTmp();
            return failEmpty(status, reason);
        };

        ws.on('error', () => failSave(500, 'save_tmp_failed'));
        req.on('aborted', () => {
            if (aborted) return;
            aborted = true;
            isNativePickerOpen = false;
            lastNativePickerClosedAt = Date.now();
            try { ws.destroy(); } catch {}
            cleanupTmp();
        });
        req.on('error', () => failSave(500, 'save_stream_error'));
        req.on('data', (chunk) => {
            if (aborted) return;
            received += chunk.length;
            if (received > MAX_SAVE_BACKUP_BYTES) {
                return failSave(413, 'too_large');
            }
            if (headBuf.length < 8) {
                headBuf = Buffer.concat([headBuf, chunk.subarray(0, 8 - headBuf.length)]);
            }
            if (!ws.write(chunk)) {
                req.pause();
                ws.once('drain', () => { if (!aborted) req.resume(); });
            }
        });
        req.on('end', () => {
            if (aborted) return;
            ws.end(() => {
                if (aborted) return;
                if (received < 12 || headBuf.toString('ascii', 0, 8) !== 'SPBK0001') {
                    return failSave(400, 'invalid_backup_header');
                }
                const downloadsDir = path.join(os.homedir(), 'Downloads');
                execFile(POWERSHELL_EXE, [
                    '-NoProfile',
                    '-NonInteractive',
                    '-STA',
                    '-File', SAVE_FILE_PS1,
                    '-DefaultName', defaultName,
                    '-InitialDir', downloadsDir
                ], {
                    windowsHide: false,
                    timeout: 300000,
                    maxBuffer: 256 * 1024
                }, (err, stdout) => {
                    isNativePickerOpen = false;
                    lastNativePickerClosedAt = Date.now();
                    if (err) {
                        cleanupTmp();
                        logServerError('local.save_backup', err);
                        return failEmpty(500, 'save_dialog_failed');
                    }
                    const raw = String(stdout || '').trim();
                    if (!raw) {
                        cleanupTmp();
                        return sendJson(res, 200, { ok: true, cancelled: true }, corsHeaders);
                    }
                    let destPath = '';
                    try {
                        const parsed = JSON.parse(raw);
                        destPath = typeof parsed === 'string' ? parsed.trim() : '';
                    } catch {
                        cleanupTmp();
                        return failEmpty(500, 'save_parse_error');
                    }
                    if (!destPath) {
                        cleanupTmp();
                        return sendJson(res, 200, { ok: true, cancelled: true }, corsHeaders);
                    }
                    if (!destPath.toLowerCase().endsWith('.spbackup')) {
                        destPath += '.spbackup';
                    }
                    try {
                        try {
                            renameSyncWithRetry(tmpPath, destPath);
                        } catch (mvErr) {
                            if (mvErr && mvErr.code === 'EXDEV') {
                                fs.copyFileSync(tmpPath, destPath);
                                cleanupTmp();
                            } else {
                                throw mvErr;
                            }
                        }
                        return sendJson(res, 200, {
                            ok: true,
                            cancelled: false,
                            filename: path.basename(destPath),
                            path: destPath,
                            size: received
                        }, corsHeaders);
                    } catch (wrErr) {
                        cleanupTmp();
                        logServerError('local.save_backup.write', wrErr);
                        return failEmpty(500, 'save_write_failed');
                    }
                });
            });
        });
        return;
    }

    const CHUNKED_UPLOAD_TTL_MS = 10 * 60 * 1000;
    const destroyChunkedUploadSession = (sess) => {
        if (!sess || sess.closed) return;
        sess.closed = true;
        const onAbort = sess.onAbort;
        sess.onAbort = null;
        activeUploads = Math.max(0, activeUploads - 1);
        const unlinkTmp = () => { try { if (fs.existsSync(sess.tmpPath)) fs.unlinkSync(sess.tmpPath); } catch {} };
        if (sess.ws && !sess.ws.closed && !sess.ws.destroyed) {
            sess.ws.once('close', unlinkTmp);
            try { sess.ws.destroy(); } catch { unlinkTmp(); }
        } else {
            unlinkTmp();
        }
        if (typeof onAbort === 'function') {
            try { onAbort(); } catch {}
        }
    };
    const pruneStaleChunkedUploads = () => {
        if (!global.__spChunkedUploads || global.__spChunkedUploads.size === 0) return;
        const now = Date.now();
        for (const [id, sess] of global.__spChunkedUploads.entries()) {
            if (!sess || sess.closed || (now - (sess.lastTouch || 0) > CHUNKED_UPLOAD_TTL_MS && !sess.busy)) {
                global.__spChunkedUploads.delete(id);
                destroyChunkedUploadSession(sess);
            }
        }
    };

    if (reqPath === '/api/custom/file/begin') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'POST' });
            return res.end();
        }
        pruneStaleChunkedUploads();
        const kind = String(params.get('kind') || '').trim().toLowerCase();
        const rule = Object.prototype.hasOwnProperty.call(UPLOAD_RULES, kind) ? UPLOAD_RULES[kind] : null;
        if (!rule) return failEmpty(400, 'invalid_kind');
        const origName = String(params.get('name') || 'file');
        const ext = path.extname(origName).toLowerCase();
        if (!rule.exts.has(ext)) return failEmpty(400, 'invalid_ext');
        pruneStaleChunkedUploads();
        if (activeUploads >= MAX_CONCURRENT_UPLOADS) return failEmpty(429, 'too_many_uploads');

        const targetDir = path.join(realRoot, rule.dir);
        let realTargetDir;
        try {
            fs.mkdirSync(targetDir, { recursive: true });
            realTargetDir = (fs.realpathSync.native || fs.realpathSync)(targetDir);
        } catch {
            return failEmpty(500, 'dir_error');
        }
        if (!isPathInsideRoot(realTargetDir, realRoot, realRootPrefix)) return failEmpty(403, 'path_outside_root');
        const uploadId = crypto.randomBytes(12).toString('hex');
        const tmpPath = path.join(realTargetDir, `.upload_${uploadId}.tmp`);
        const desiredStem = sanitizeMediaFileStem(origName, kind === 'bg' ? 'background' : kind);
        let ws = null;
        try { ws = fs.createWriteStream(tmpPath, { flags: 'wx' }); } catch { return failEmpty(500, 'write_open_error'); }
        activeUploads++;
        const session = {
            uploadId, kind, rule, realTargetDir, tmpPath, desiredStem, ext, ws,
            hasher: crypto.createHash('sha256'),
            written: 0, headChunks: [], headBytes: 0,
            busy: false, closed: false, lastTouch: Date.now()
        };
        ws.on('error', () => { session.writeFailed = true; });
        if (!global.__spChunkedUploads) global.__spChunkedUploads = new Map();
        global.__spChunkedUploads.set(uploadId, session);
        return sendJson(res, 200, { ok: true, uploadId });
    }

    if (reqPath === '/api/custom/file/chunk') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'POST' });
            return res.end();
        }
        const uploadId = String(params.get('uploadId') || '').trim();
        const session = global.__spChunkedUploads && global.__spChunkedUploads.get(uploadId);
        if (!session || session.closed) return failEmpty(404, 'unknown_upload');
        if (session.busy) return failEmpty(409, 'upload_busy');
        if (session.writeFailed) return failEmpty(500, 'write_error');
        session.busy = true;
        session.lastTouch = Date.now();
        let aborted = false;
        const onDrain = () => { if (!aborted && !session.closed) req.resume(); };
        session.ws.on('drain', onDrain);
        let handleExternalAbort = null;
        const done = () => {
            if (session.ws) session.ws.removeListener('drain', onDrain);
            if (session.onAbort === handleExternalAbort) session.onAbort = null;
            session.busy = false;
            session.lastTouch = Date.now();
        };
        handleExternalAbort = () => {
            if (aborted) return;
            aborted = true;
            done();
            failEmpty(409, 'upload_aborted');
            try { req.resume(); } catch {}
            try { if (!req.destroyed) req.destroy(); } catch {}
        };
        session.onAbort = handleExternalAbort;
        req.on('data', (chunk) => {
            if (aborted || session.closed || !session.ws || session.ws.destroyed) {
                if (!aborted) handleExternalAbort();
                return;
            }
            if ((session.written + chunk.length) > session.rule.maxBytes) {
                aborted = true;
                req.pause();
                done();
                global.__spChunkedUploads?.delete(uploadId);
                destroyChunkedUploadSession(session);
                return failEmpty(413, 'too_large');
            }
            session.written += chunk.length;
            session.hasher.update(chunk);
            if (session.rule.checkImage && session.headBytes < 512) {
                const need = Math.min(chunk.length, 512 - session.headBytes);
                session.headChunks.push(chunk.subarray(0, need));
                session.headBytes += need;
            }
            if (!session.ws.write(chunk)) req.pause();
        });
        const abortSession = () => {
            if (aborted) return;
            aborted = true;
            done();
            global.__spChunkedUploads?.delete(uploadId);
            destroyChunkedUploadSession(session);
        };
        req.on('aborted', abortSession);
        req.on('close', () => {
            if (!aborted && !req.complete) abortSession();
        });
        req.on('error', () => {
            if (!aborted) {
                abortSession();
                failEmpty(400, 'req_error');
            }
        });
        req.on('end', () => {
            if (aborted || session.closed || !session.ws || session.ws.destroyed) {
                if (!aborted) handleExternalAbort();
                return;
            }
            done();
            if (session.writeFailed) return failEmpty(500, 'write_error');
            sendJson(res, 200, { ok: true, written: session.written });
        });
        return;
    }

    if (reqPath === '/api/custom/file/abort') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'POST' });
            return res.end();
        }
        const uploadId = String(params.get('uploadId') || '').trim();
        const session = global.__spChunkedUploads && global.__spChunkedUploads.get(uploadId);
        if (session) {
            global.__spChunkedUploads.delete(uploadId);
            destroyChunkedUploadSession(session);
        }
        return sendJson(res, 200, { ok: true });
    }

    if (reqPath === '/api/custom/file/finish') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'POST' });
            return res.end();
        }
        const uploadId = String(params.get('uploadId') || '').trim();
        const session = global.__spChunkedUploads && global.__spChunkedUploads.get(uploadId);
        if (!session || session.closed) return failEmpty(404, 'unknown_upload');
        if (session.busy) return failEmpty(409, 'upload_busy');
        global.__spChunkedUploads.delete(uploadId);
        session.closed = true;
        const unlinkTmp = () => { try { fs.unlinkSync(session.tmpPath); } catch {} };
        const finalize = () => {
            activeUploads = Math.max(0, activeUploads - 1);
            if (session.writeFailed || session.written <= 0 || (session.rule.checkImage && !isSafeRasterHeader(Buffer.concat(session.headChunks)))) {
                unlinkTmp();
                return failEmpty(400, 'empty_or_bad_image');
            }
            const sha256 = session.hasher.digest('hex');
            withManifestLock(() => {
                const manifest = readCustomManifestSync({ strict: false });
                const resolved = findMatchingFileInDirSync(session.realTargetDir, session.rule.dir, session.desiredStem, session.ext, sha256, session.written, manifest);
                if (resolved.deduplicated) {
                    unlinkTmp();
                    return sendJson(res, 200, { ok: true, path: resolved.relPath, size: session.written, sha256, deduplicated: true });
                }
                if (!isPathInsideRoot(resolved.targetPath, realRoot, realRootPrefix)) {
                    unlinkTmp();
                    return failEmpty(403, 'path_outside_root');
                }
                renameSyncWithRetry(session.tmpPath, resolved.targetPath);
                fileHashCache.delete(resolved.targetPath);
                sendJson(res, 200, { ok: true, path: resolved.relPath, size: session.written, sha256, deduplicated: false });
            }).catch((err) => {
                logServerError('upload.chunked.rename', err);
                unlinkTmp();
                failEmpty(500, 'rename_error');
            });
        };
        if (session.ws.closed || session.ws.destroyed) {
            queueMicrotask(finalize);
        } else {
            session.ws.once('close', finalize);
            session.ws.end();
        }
        return;
    }

    if (reqPath === '/api/custom/file') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'POST' });
            return res.end();
        }
        const kind = String(params.get('kind') || '').trim().toLowerCase();
        const rule = Object.prototype.hasOwnProperty.call(UPLOAD_RULES, kind) ? UPLOAD_RULES[kind] : null;
        if (!rule) return failEmpty(400, 'invalid_kind');
        const origName = String(params.get('name') || 'file');
        const ext = path.extname(origName).toLowerCase();
        if (!rule.exts.has(ext)) return failEmpty(400, 'invalid_ext');
        const cl = Number(req.headers['content-length'] || 0);
        if (Number.isFinite(cl) && cl > rule.maxBytes) return failEmpty(413, 'too_large');

        const targetDir = path.join(realRoot, rule.dir);
        let realTargetDir;
        try {
            fs.mkdirSync(targetDir, { recursive: true });
            realTargetDir = (fs.realpathSync.native || fs.realpathSync)(targetDir);
        } catch {
            return failEmpty(500, 'dir_error');
        }
        if (!isPathInsideRoot(realTargetDir, realRoot, realRootPrefix)) return failEmpty(403, 'path_outside_root');
        const rand = crypto.randomBytes(6).toString('hex');
        const tmpPath = path.join(realTargetDir, `.upload_${rand}.tmp`);
        const desiredStem = sanitizeMediaFileStem(origName, kind === 'bg' ? 'background' : kind);

        pruneStaleChunkedUploads();
        if (activeUploads >= MAX_CONCURRENT_UPLOADS) return failEmpty(429, 'too_many_uploads');

        let ws = null;
        try { ws = fs.createWriteStream(tmpPath, { flags: 'wx' }); } catch { return failEmpty(500, 'write_open_error'); }
        activeUploads++;
        let uploadSlotReleased = false;
        const releaseUploadSlot = () => {
            if (uploadSlotReleased) return;
            uploadSlotReleased = true;
            activeUploads = Math.max(0, activeUploads - 1);
        };
        const hasher = crypto.createHash('sha256');
        let written = 0;
        let headChunks = [];
        let headBytes = 0;
        let aborted = false;
        let finalized = false;
        const unlinkTmp = () => { try { fs.unlinkSync(tmpPath); } catch {} };
        const cleanupTmp = () => {
            releaseUploadSlot();
            if (ws && !ws.closed) {
                ws.once('close', () => { if (!finalized) unlinkTmp(); });
                if (!ws.destroyed) { try { ws.destroy(); } catch {} }
            } else if (!finalized) {
                unlinkTmp();
            }
        };
        req.on('data', (chunk) => {
            if (aborted) return;
            written += chunk.length;
            if (written > rule.maxBytes) {
                aborted = true;
                req.pause();
                cleanupTmp();
                return failEmpty(413, 'too_large');
            }
            hasher.update(chunk);
            if (rule.checkImage && headBytes < 512) {
                const need = Math.min(chunk.length, 512 - headBytes);
                headChunks.push(chunk.subarray(0, need));
                headBytes += need;
            }
            if (!ws.write(chunk)) req.pause();
        });
        ws.on('drain', () => { if (!aborted) req.resume(); });
        ws.on('error', () => {
            if (aborted) return;
            aborted = true;
            cleanupTmp();
            failEmpty(500, 'write_error');
        });
        req.on('aborted', () => {
            if (aborted) return;
            aborted = true;
            cleanupTmp();
        });
        req.on('close', () => {
            if (!req.complete && !aborted) {
                aborted = true;
                cleanupTmp();
            }
        });
        req.on('error', () => {
            if (aborted) return;
            aborted = true;
            cleanupTmp();
            failEmpty(400, 'req_error');
        });
        req.on('end', () => {
            if (aborted) return;
            ws.once('close', () => {
                releaseUploadSlot();
                if (aborted) return;
                if (written <= 0 || (rule.checkImage && !isSafeRasterHeader(Buffer.concat(headChunks)))) {
                    unlinkTmp();
                    return failEmpty(400, 'empty_or_bad_image');
                }
                const sha256 = hasher.digest('hex');
                withManifestLock(() => {
                    const manifest = readCustomManifestSync({ strict: false });
                    const resolved = findMatchingFileInDirSync(realTargetDir, rule.dir, desiredStem, ext, sha256, written, manifest);
                    if (resolved.deduplicated) {
                        unlinkTmp();
                        finalized = true;
                        return sendJson(res, 200, { ok: true, path: resolved.relPath, size: written, sha256, deduplicated: true });
                    }
                    if (!isPathInsideRoot(resolved.targetPath, realRoot, realRootPrefix)) {
                        unlinkTmp();
                        return failEmpty(403, 'path_outside_root');
                    }
                    renameSyncWithRetry(tmpPath, resolved.targetPath);
                    finalized = true;
                    fileHashCache.delete(resolved.targetPath);
                    sendJson(res, 200, { ok: true, path: resolved.relPath, size: written, sha256, deduplicated: false });
                }).catch((err) => {
                    logServerError('upload.rename', err);
                    unlinkTmp();
                    failEmpty(500, 'rename_error');
                });
            });
            ws.end();
        });
        return;
    }

    if (reqPath === '/api/custom/bg') {
        if (req.method === 'POST') {
            readJsonBody(req, MAX_API_JSON_BYTES).then((body) => withManifestLock(() => {
                const bgPath = typeof body.path === 'string' ? body.path.trim() : '';
                if (!verifyUploadedFileExists(bgPath, 'background')) return failEmpty(400, 'missing_bg');
                const manifest = readCustomManifestSync({ strict: true });
                const existing = manifest.bgs.find((b) => b && typeof b.bg === 'string' && b.bg.toLowerCase() === bgPath.toLowerCase());
                if (existing) {
                    const bgHash = hashRelMediaSync(bgPath, 'background');
                    if (bgHash) {
                        existing.fileSha256 = bgHash.sha256;
                        existing.fileSize = bgHash.size;
                    }
                    return sendJson(res, 200, { ok: true, entry: existing, deduplicated: true });
                }
                if (manifest.bgs.length >= MAX_CUSTOM_BGS) return failEmpty(409, 'max_bgs');
                const derivedName = path.basename(bgPath, path.extname(bgPath)) || 'Custom BG';
                const cleanName = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : derivedName;
                const bgHash = hashRelMediaSync(bgPath, 'background');
                const entry = {
                    id: `disk-bg-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
                    name: cleanName,
                    bg: bgPath,
                    thumb: bgPath,
                    fileSha256: bgHash ? bgHash.sha256 : '',
                    fileSize: bgHash ? bgHash.size : 0,
                    createdAt: Date.now()
                };
                manifest.bgs.push(entry);
                writeCustomManifestSync(manifest);
                sendJson(res, 200, { ok: true, entry });
            })).catch((err) => {
                const status = err && err.statusCode ? err.statusCode : 500;
                if (status >= 500) logServerError('bg.post', err);
                failEmpty(status, status === 413 ? 'too_large' : 'manifest_error');
            });
            return;
        }
        if (req.method === 'DELETE') {
            const id = String(params.get('id') || '').trim();
            if (!id) return failEmpty(400, 'missing_id');
            withManifestLock(() => {
                const manifest = readCustomManifestSync({ strict: true, allowOversized: true });
                const idx = manifest.bgs.findIndex((b) => b && b.id === id);
                if (idx === -1) return sendJson(res, 200, { ok: true, deleted: false });
                let builtinBgCount = 0;
                const bgManifestPath = path.join(realRoot, 'bg_manifest.json');
                if (fs.existsSync(bgManifestPath)) {
                    const bgs = JSON.parse(fs.readFileSync(bgManifestPath, 'utf8'));
                    if (Array.isArray(bgs)) builtinBgCount = Math.max(0, bgs.length - 1);
                }
                if (builtinBgCount + (manifest.bgs.length - 1) < 1) return failEmpty(409, 'last_bg');
                const [removed] = manifest.bgs.splice(idx, 1);
                if (removed && removed.bg) {
                    const removedKey = String(removed.bg).replace(/\\/g, '/').toLowerCase();
                    for (const s of manifest.songs) {
                        if (s && typeof s.defaultBgKey === 'string' && s.defaultBgKey.replace(/\\/g, '/').toLowerCase() === removedKey) {
                            s.defaultBgKey = '';
                        }
                    }
                }
                writeCustomManifestSync(manifest);
                safeUnlinkMediaPaths([removed.bg, removed.thumb], manifest);
                sendJson(res, 200, { ok: true, deleted: true });
            }).catch((err) => {
                logServerError('bg.delete', err);
                failEmpty(500, 'manifest_error');
            });
            return;
        }
        res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'POST, DELETE' });
        return res.end();
    }

    if (reqPath === '/api/custom/song') {
        if (req.method === 'POST') {
            readJsonBody(req, MAX_API_JSON_BYTES).then((body) => withManifestLock(() => {
                const mvAsAudio = Boolean(body.mvAsAudio);
                const musicFile = typeof body.musicFile === 'string' ? body.musicFile.trim() : '';
                if (!verifyUploadedFileExists(musicFile, mvAsAudio ? 'mv' : 'music')) return failEmpty(400, 'missing_music');
                const coverImage = typeof body.coverImage === 'string' ? body.coverImage.trim() : '';
                if (coverImage && !verifyUploadedFileExists(coverImage, 'cover')) return failEmpty(400, 'missing_cover');
                const mv = typeof body.mv === 'string' ? body.mv.trim() : '';
                if (mv && !verifyUploadedFileExists(mv, 'mv')) return failEmpty(400, 'missing_mv');

                const subtitle = Object.create(null);
                if (body.subtitle && typeof body.subtitle === 'object' && !Array.isArray(body.subtitle)) {
                    for (const [lang, subPath] of Object.entries(body.subtitle)) {
                        if (!SUB_LANGS_SET.has(lang) || typeof subPath !== 'string' || !subPath.trim()) continue;
                        const cleanSub = subPath.trim();
                        if (!verifyUploadedFileExists(cleanSub, 'subtitle')) return failEmpty(400, 'missing_subtitle');
                        subtitle[lang] = cleanSub;
                    }
                }
                const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 80) : 'Custom Track';
                const artist = typeof body.artist === 'string' ? body.artist.trim().slice(0, 80) : '';
                const audioName = typeof body.audioName === 'string' ? body.audioName.trim().slice(0, 120) : title;
                const durationSec = (typeof body.durationSec === 'number' && Number.isFinite(body.durationSec) && body.durationSec > 0) ? body.durationSec : 0;
                const defaultBgKey = typeof body.defaultBgKey === 'string' ? body.defaultBgKey.trim().slice(0, 260) : '';
                const karaokeData = (body.karaokeData && typeof body.karaokeData === 'object' && !Array.isArray(body.karaokeData)) ? body.karaokeData : null;
                if (karaokeData && Buffer.byteLength(JSON.stringify(karaokeData), 'utf8') > MAX_KARAOKE_ENTRY_BYTES) {
                    return failEmpty(413, 'karaoke_too_large');
                }

                const manifest = readCustomManifestSync({ strict: true });
                const editId = typeof body.id === 'string' ? body.id.trim() : '';
                const existingIdx = editId ? manifest.songs.findIndex((s) => s && s.id === editId) : -1;
                if (editId && existingIdx === -1) return failEmpty(404, 'not_found');
                const candidatePaths = [musicFile, coverImage, mv, ...Object.values(subtitle)];
                if (!editId && manifest.songs.length >= MAX_CUSTOM_SONGS) {
                    safeUnlinkMediaPaths(candidatePaths, manifest);
                    return failEmpty(409, 'max_songs');
                }

                const oldPaths = [];
                if (existingIdx >= 0) {
                    const prev = manifest.songs[existingIdx];
                    if (prev.musicFile) oldPaths.push(prev.musicFile);
                    if (prev.coverImage) oldPaths.push(prev.coverImage);
                    if (prev.mv) oldPaths.push(prev.mv);
                    if (prev.subtitle && typeof prev.subtitle === 'object') {
                        Object.values(prev.subtitle).forEach((p) => { if (p) oldPaths.push(p); });
                    }
                }

                const audioHash = hashRelMediaSync(musicFile, mvAsAudio ? 'mv' : 'music');
                if (audioHash && audioHash.sha256 && audioHash.size > 0) {
                    for (const s of manifest.songs) {
                        if (!s || s.id === editId) continue;
                        let sSha = typeof s.audioSha256 === 'string' ? s.audioSha256 : '';
                        let sSize = Number(s.audioSize) || 0;
                        if ((!sSha || !sSize) && s.musicFile) {
                            const h = hashRelMediaSync(s.musicFile, s.mvAsAudio ? 'mv' : 'music');
                            if (h) {
                                sSha = h.sha256;
                                sSize = h.size;
                                s.audioSha256 = sSha;
                                s.audioSize = sSize;
                            }
                        }
                        if (sSha === audioHash.sha256 && sSize === audioHash.size) {
                            safeUnlinkMediaPaths(candidatePaths, manifest);
                            return sendJson(res, 409, { ok: false, error: 'duplicate_song', existingTitle: s.title || '' });
                        }
                    }
                    const dataPath = path.join(realRoot, 'data.json');
                    if (fs.existsSync(dataPath)) {
                        try {
                            const builtins = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
                            if (Array.isArray(builtins)) {
                                for (const b of builtins) {
                                    if (!b || typeof b.musicFile !== 'string' || !isSafeMediaRelPath(b.musicFile, 'music')) continue;
                                    const fullPath = path.resolve(realRoot, b.musicFile);
                                    let st = null;
                                    try { st = fs.lstatSync(fullPath); } catch {}
                                    if (!st || st.isSymbolicLink() || !st.isFile() || st.size !== audioHash.size) continue;
                                    let realMusic = '';
                                    try { realMusic = (fs.realpathSync.native || fs.realpathSync)(fullPath); } catch {}
                                    if (!realMusic || !isPathInsideRoot(realMusic, realRoot, realRootPrefix)) continue;
                                    const bh = hashFileSync(realMusic);
                                    if (bh && bh.sha256 === audioHash.sha256) {
                                        const bTitle = (b.title && typeof b.title === 'object') ? (b.title.en || b.title.ja || b.title.romaji || '') : (b.title || '');
                                        safeUnlinkMediaPaths(candidatePaths, manifest);
                                        return sendJson(res, 409, { ok: false, error: 'duplicate_song', existingTitle: String(bTitle || '') });
                                    }
                                }
                            }
                        } catch {}
                    }
                }
                const coverHash = coverImage ? hashRelMediaSync(coverImage, 'cover') : null;
                const mvHash = (mv && !mvAsAudio) ? hashRelMediaSync(mv, 'mv') : null;

                const entry = {
                    id: existingIdx >= 0 ? editId : `disk-song-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
                    title,
                    artist,
                    audioName,
                    mvAsAudio,
                    musicFile,
                    coverImage,
                    mv,
                    subtitle,
                    karaokeData,
                    durationSec,
                    defaultBgKey,
                    audioSha256: audioHash ? audioHash.sha256 : '',
                    audioSize: audioHash ? audioHash.size : 0,
                    coverSha256: coverHash ? coverHash.sha256 : '',
                    mvSha256: mvHash ? mvHash.sha256 : '',
                    createdAt: existingIdx >= 0 ? (manifest.songs[existingIdx].createdAt || Date.now()) : Date.now(),
                    updatedAt: Date.now()
                };
                if (existingIdx >= 0) manifest.songs[existingIdx] = entry;
                else manifest.songs.push(entry);

                writeCustomManifestSync(manifest);
                if (oldPaths.length > 0) safeUnlinkMediaPaths(oldPaths, manifest);
                sendJson(res, 200, { ok: true, entry });
            })).catch((err) => {
                const status = err && err.statusCode ? err.statusCode : 500;
                if (status >= 500) logServerError('song.post', err);
                failEmpty(status, status === 413 ? 'too_large' : 'manifest_error');
            });
            return;
        }
        if (req.method === 'DELETE') {
            const id = String(params.get('id') || '').trim();
            if (!id) return failEmpty(400, 'missing_id');
            withManifestLock(() => {
                const manifest = readCustomManifestSync({ strict: true, allowOversized: true });
                const idx = manifest.songs.findIndex((s) => s && s.id === id);
                if (idx === -1) return sendJson(res, 200, { ok: true, deleted: false });
                let builtinSongCount = 0;
                const dataPath = path.join(realRoot, 'data.json');
                if (fs.existsSync(dataPath)) {
                    const songs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
                    if (Array.isArray(songs)) builtinSongCount = songs.length;
                }
                if (builtinSongCount + (manifest.songs.length - 1) < 1) return failEmpty(409, 'last_song');
                const [removed] = manifest.songs.splice(idx, 1);
                writeCustomManifestSync(manifest);
                const owned = [removed.musicFile, removed.coverImage, removed.mv];
                if (removed.subtitle && typeof removed.subtitle === 'object') {
                    owned.push(...Object.values(removed.subtitle));
                }
                safeUnlinkMediaPaths(owned, manifest);
                sendJson(res, 200, { ok: true, deleted: true });
            }).catch((err) => {
                logServerError('song.delete', err);
                failEmpty(500, 'manifest_error');
            });
            return;
        }
        res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'POST, DELETE' });
        return res.end();
    }

    if (reqPath === '/api/builtin/song') {
        if (req.method === 'PUT') {
            readJsonBody(req, MAX_API_JSON_BYTES).then((body) => withManifestLock(() => {
                const musicKey = String(body.key || params.get('key') || '').trim().replace(/\\/g, '/');
                if (!musicKey) return failEmpty(400, 'missing_key');
                const dataPath = path.join(realRoot, 'data.json');
                if (!fs.existsSync(dataPath)) return failEmpty(404, 'not_found');
                const songs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
                if (!Array.isArray(songs)) return failEmpty(500, 'manifest_error');
                const idx = songs.findIndex((s) => s && typeof s.musicFile === 'string' && s.musicFile.replace(/\\/g, '/').toLowerCase() === musicKey.toLowerCase());
                if (idx === -1) return failEmpty(404, 'not_found');
                const prev = songs[idx];

                const normRel = (p) => String(p || '').trim().replace(/\\/g, '/');
                const isPrevPath = (p, prevVal) => Boolean(p && prevVal && normRel(p).toLowerCase() === normRel(prevVal).toLowerCase());

                const musicFile = typeof body.musicFile === 'string' ? normRel(body.musicFile) : normRel(prev.musicFile);
                if (!musicFile || (!isPrevPath(musicFile, prev.musicFile) && !verifyUploadedFileExists(musicFile, 'music'))) {
                    return failEmpty(400, 'missing_music');
                }
                if (!isPrevPath(musicFile, prev.musicFile)) {
                    const audioHash = hashRelMediaSync(musicFile, 'music');
                    if (audioHash && audioHash.sha256 && audioHash.size > 0) {
                        for (let i = 0; i < songs.length; i++) {
                            if (i === idx) continue;
                            const b = songs[i];
                            if (!b || typeof b.musicFile !== 'string' || !isSafeMediaRelPath(b.musicFile, 'music')) continue;
                            const bh = hashRelMediaSync(b.musicFile, 'music');
                            if (bh && bh.size === audioHash.size && bh.sha256 === audioHash.sha256) {
                                const bTitle = (b.title && typeof b.title === 'object') ? (b.title.en || b.title.ja || b.title.romaji || '') : (b.title || '');
                                return sendJson(res, 409, { ok: false, error: 'duplicate_audio', existingTitle: String(bTitle || '') });
                            }
                        }
                        const customManifestCheck = readCustomManifestSync({ strict: true, allowOversized: true });
                        for (const s of customManifestCheck.songs) {
                            if (!s) continue;
                            let sSha = typeof s.audioSha256 === 'string' ? s.audioSha256 : '';
                            let sSize = Number(s.audioSize) || 0;
                            if ((!sSha || !sSize) && s.musicFile) {
                                const h = hashRelMediaSync(s.musicFile, s.mvAsAudio ? 'mv' : 'music');
                                if (h) { sSha = h.sha256; sSize = h.size; }
                            }
                            if (sSha === audioHash.sha256 && sSize === audioHash.size) {
                                return sendJson(res, 409, { ok: false, error: 'duplicate_audio', existingTitle: String(s.title || '') });
                            }
                        }
                    }
                }
                const coverImage = typeof body.coverImage === 'string' ? normRel(body.coverImage) : normRel(prev.coverImage);
                if (coverImage && !isPrevPath(coverImage, prev.coverImage) && !verifyUploadedFileExists(coverImage, 'cover')) {
                    return failEmpty(400, 'missing_cover');
                }
                const mv = typeof body.mv === 'string' ? normRel(body.mv) : normRel(prev.mv);
                if (mv && !isPrevPath(mv, prev.mv) && !verifyUploadedFileExists(mv, 'mv')) {
                    return failEmpty(400, 'missing_mv');
                }

                const prevSubs = (prev.subtitle && typeof prev.subtitle === 'object') ? prev.subtitle : {};
                const subtitle = Object.create(null);
                if (body.subtitle && typeof body.subtitle === 'object' && !Array.isArray(body.subtitle)) {
                    for (const lang of SUB_LANGS_SET) {
                        const subPath = typeof body.subtitle[lang] === 'string' ? normRel(body.subtitle[lang]) : '';
                        if (!subPath) { subtitle[lang] = ''; continue; }
                        if (!isPrevPath(subPath, prevSubs[lang]) && !verifyUploadedFileExists(subPath, 'subtitle')) {
                            return failEmpty(400, 'missing_subtitle');
                        }
                        subtitle[lang] = subPath;
                    }
                } else {
                    for (const lang of SUB_LANGS_SET) subtitle[lang] = prevSubs[lang] || '';
                }

                const newTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : '';
                let nextTitle = prev.title;
                if (newTitle) {
                    if (prev.title && typeof prev.title === 'object') {
                        const vals = Object.values(prev.title).map((v) => String(v || '').trim());
                        if (!vals.includes(newTitle)) {
                            nextTitle = { ja: newTitle, romaji: newTitle, ko: newTitle, zh: newTitle, id: newTitle, en: newTitle };
                        }
                    } else {
                        nextTitle = newTitle;
                    }
                }
                const getBuiltinSongKey = (s) => {
                    if (!s || typeof s !== 'object') return '';
                    if (s.title && typeof s.title === 'object') {
                        return String(s.title.ja || s.title.romaji || JSON.stringify(s.title));
                    }
                    return String(s.title || s.musicFile || '');
                };
                const nextSongKey = getBuiltinSongKey({ ...prev, title: nextTitle, musicFile });
                if (nextSongKey && songs.some((other, i) => i !== idx && other && getBuiltinSongKey(other) === nextSongKey)) {
                    return sendJson(res, 409, { ok: false, error: 'duplicate_title' });
                }
                const hasArtist = typeof body.artist === 'string';
                const newArtist = hasArtist ? body.artist.trim().slice(0, 80) : '';
                let nextArtist = prev.artist;
                if (hasArtist) {
                    if (prev.artist && typeof prev.artist === 'object') {
                        const vals = Object.values(prev.artist).map((v) => String(v || '').trim());
                        if (!vals.includes(newArtist)) {
                            nextArtist = { ja: newArtist, romaji: newArtist, ko: newArtist, zh: newArtist, id: newArtist, en: newArtist };
                        }
                    } else {
                        nextArtist = newArtist;
                    }
                }

                const durationSec = (typeof body.durationSec === 'number' && Number.isFinite(body.durationSec) && body.durationSec > 0)
                    ? body.durationSec
                    : (Number(prev.durationSec) || 0);
                const defaultBgKey = typeof body.defaultBgKey === 'string' ? normRel(body.defaultBgKey).slice(0, 260) : normRel(prev.defaultBgKey || '');
                let nextDefaultBg = Number(prev.default_bg) || 0;
                let nextDefaultBgKey = defaultBgKey;
                if (typeof body.defaultBgKey === 'string') {
                    if (!defaultBgKey) {
                        nextDefaultBg = 0;
                        nextDefaultBgKey = '';
                    } else {
                        let matchedIdx = -1;
                        const bgPath = path.join(realRoot, 'bg_manifest.json');
                        if (fs.existsSync(bgPath)) {
                            try {
                                const bgs = JSON.parse(fs.readFileSync(bgPath, 'utf8'));
                                if (Array.isArray(bgs)) {
                                    matchedIdx = bgs.findIndex((b, i) => i >= 1 && b && normRel(b.bg).toLowerCase() === defaultBgKey.toLowerCase());
                                }
                            } catch {}
                        }
                        if (matchedIdx >= 1) {
                            nextDefaultBg = matchedIdx;
                            nextDefaultBgKey = '';
                        } else if (!isSafeMediaRelPath(defaultBgKey, 'background')) {
                            return failEmpty(400, 'invalid_bg');
                        }
                    }
                }

                const nextEntry = {
                    ...prev,
                    title: nextTitle,
                    artist: nextArtist,
                    musicFile,
                    coverImage,
                    mv,
                    subtitle,
                    durationSec,
                    default_bg: nextDefaultBg
                };
                if (nextDefaultBgKey) nextEntry.defaultBgKey = nextDefaultBgKey;
                else delete nextEntry.defaultBgKey;
                songs[idx] = nextEntry;
                writeJsonAtomicSync(dataPath, songs);
                cachedBundledPaths = null;

                const customManifest = readCustomManifestSync({ strict: true, allowOversized: true });
                const stillUsedByBuiltin = new Set();
                for (const s of songs) {
                    if (!s) continue;
                    if (s.musicFile) stillUsedByBuiltin.add(normRel(s.musicFile).toLowerCase());
                    if (s.coverImage) stillUsedByBuiltin.add(normRel(s.coverImage).toLowerCase());
                    if (s.mv) stillUsedByBuiltin.add(normRel(s.mv).toLowerCase());
                    if (s.subtitle && typeof s.subtitle === 'object') {
                        Object.values(s.subtitle).forEach((p) => { if (p) stillUsedByBuiltin.add(normRel(p).toLowerCase()); });
                    }
                }
                const oldOwned = [prev.musicFile, prev.coverImage, prev.mv, ...Object.values(prevSubs)]
                    .filter((p) => p && !stillUsedByBuiltin.has(normRel(p).toLowerCase()));
                if (oldOwned.length > 0) safeUnlinkMediaPaths(oldOwned, customManifest);

                sendJson(res, 200, { ok: true, entry: nextEntry });
            })).catch((err) => {
                const status = err && err.statusCode ? err.statusCode : 500;
                if (status >= 500) logServerError('builtin.song.put', err);
                failEmpty(status, status === 413 ? 'too_large' : 'manifest_error');
            });
            return;
        }
        if (req.method !== 'DELETE') {
            res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'PUT, DELETE' });
            return res.end();
        }
        const musicKey = String(params.get('key') || '').trim().replace(/\\/g, '/');
        if (!musicKey) return failEmpty(400, 'missing_key');
        withManifestLock(() => {
            const dataPath = path.join(realRoot, 'data.json');
            if (!fs.existsSync(dataPath)) return sendJson(res, 200, { ok: true, deleted: false });
            const songs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
            if (!Array.isArray(songs)) return failEmpty(500, 'manifest_error');
            const idx = songs.findIndex((s) => s && typeof s.musicFile === 'string' && s.musicFile.replace(/\\/g, '/').toLowerCase() === musicKey.toLowerCase());
            if (idx === -1) return sendJson(res, 200, { ok: true, deleted: false });
            const customManifest = readCustomManifestSync({ strict: true, allowOversized: true });
            if ((songs.length - 1) + customManifest.songs.length < 1) return failEmpty(409, 'last_song');
            const [removed] = songs.splice(idx, 1);
            writeJsonAtomicSync(dataPath, songs);
            cachedBundledPaths = null;
            const owned = [removed.musicFile, removed.coverImage, removed.mv, removed.genericSubtitle];
            if (removed.subtitle && typeof removed.subtitle === 'object') {
                owned.push(...Object.values(removed.subtitle));
            }
            safeUnlinkMediaPaths(owned, customManifest);
            sendJson(res, 200, { ok: true, deleted: true });
        }).catch((err) => {
            logServerError('builtin.song.delete', err);
            failEmpty(500, 'manifest_error');
        });
        return;
    }

    if (reqPath === '/api/builtin/bg') {
        if (req.method !== 'DELETE') {
            res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'DELETE' });
            return res.end();
        }
        const bgKey = String(params.get('bg') || '').trim().replace(/\\/g, '/');
        if (!bgKey) return failEmpty(400, 'missing_bg');
        withManifestLock(() => {
            const bgPath = path.join(realRoot, 'bg_manifest.json');
            if (!fs.existsSync(bgPath)) return sendJson(res, 200, { ok: true, deleted: false });
            const bgs = JSON.parse(fs.readFileSync(bgPath, 'utf8'));
            if (!Array.isArray(bgs)) return failEmpty(500, 'manifest_error');
            const idx = bgs.findIndex((b, i) => i >= 1 && b && typeof b.bg === 'string' && b.bg.replace(/\\/g, '/').toLowerCase() === bgKey.toLowerCase());
            if (idx === -1) return sendJson(res, 200, { ok: true, deleted: false });
            const customManifest = readCustomManifestSync({ strict: true, allowOversized: true });
            if ((bgs.length - 2) + customManifest.bgs.length < 1) return failEmpty(409, 'last_bg');
            const [removed] = bgs.splice(idx, 1);
            writeJsonAtomicSync(bgPath, bgs);
            const fallbackDefBg = bgs.length > 1 ? 1 : 0;
            const dataPath = path.join(realRoot, 'data.json');
            if (fs.existsSync(dataPath)) {
                try {
                    const songs = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
                    if (Array.isArray(songs)) {
                        let changed = false;
                        for (const s of songs) {
                            if (!s || typeof s.default_bg !== 'number') continue;
                            if (s.default_bg === idx) { s.default_bg = fallbackDefBg; changed = true; }
                            else if (s.default_bg > idx) { s.default_bg -= 1; changed = true; }
                        }
                        if (changed) writeJsonAtomicSync(dataPath, songs);
                    }
                } catch {}
            }
            const removedBgNorm = bgKey.toLowerCase();
            let customDefChanged = false;
            for (const cs of customManifest.songs) {
                if (cs && typeof cs.defaultBgKey === 'string' && cs.defaultBgKey.replace(/\\/g, '/').toLowerCase() === removedBgNorm) {
                    cs.defaultBgKey = '';
                    customDefChanged = true;
                }
            }
            if (customDefChanged) writeCustomManifestSync(customManifest);
            cachedBundledPaths = null;
            const owned = [removed.bg, removed.thumb];
            if (removed.sprite && typeof removed.sprite === 'object' && removed.sprite.url) {
                owned.push(removed.sprite.url);
            }
            safeUnlinkMediaPaths(owned, customManifest);
            sendJson(res, 200, { ok: true, deleted: true });
        }).catch((err) => {
            logServerError('builtin.bg.delete', err);
            failEmpty(500, 'manifest_error');
        });
        return;
    }

    if (reqPath === '/api/custom/cleanup') {
        if (req.method !== 'POST') {
            res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'POST' });
            return res.end();
        }
        readJsonBody(req, 65536).then((body) => withManifestLock(() => {
            const paths = Array.isArray(body.paths) ? body.paths.slice(0, 20) : [];
            const manifest = readCustomManifestSync({ strict: true });
            safeUnlinkMediaPaths(paths, manifest);
            sendJson(res, 200, { ok: true });
        })).catch((err) => {
            const status = err && err.statusCode ? err.statusCode : 500;
            if (status >= 500) logServerError('cleanup.post', err);
            failEmpty(status, status === 413 ? 'too_large' : 'manifest_error');
        });
        return;
    }

    failEmpty(404, 'not_found');
}
const HTML_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
let realRoot;
try {
    realRoot = (fs.realpathSync.native || fs.realpathSync)(root);
} catch (err) {
    if (err && err.code === 'ENOENT' && process.platform === 'win32' && process.env.SONGPLAYER_DISABLE_AUTOCLEAN !== '1') {
        try {
            const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
            const startupDir = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
            for (const name of ['SongPlayerWallpaper_LocalServer.lnk', 'SongPlayerWallpaper_LocalServer.vbs']) {
                const p = path.join(startupDir, name);
                if (fs.existsSync(p)) fs.unlinkSync(p);
            }
        } catch {}
        process.exit(0);
    }
    console.error(`Invalid serve root "${root}": ${err && err.message ? err.message : err}`);
    process.exit(1);
}
const realRootPrefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
const ALLOWED_HOSTS = new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
    ...(port === 80 ? ['127.0.0.1', 'localhost', '[::1]'] : [])
]);
const ALLOWED_ORIGINS = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
    ...(port === 80 ? ['http://127.0.0.1', 'http://localhost', 'http://[::1]'] : [])
]);
const SECURITY_HEADERS = Object.freeze({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
});
const isWin = process.platform === 'win32';
function isPathInsideRoot(candidate, base, basePrefix) {
    if (isWin) {
        const cLow = candidate.toLowerCase();
        return cLow === base.toLowerCase() || cLow.startsWith(basePrefix.toLowerCase());
    }
    return candidate === base || candidate.startsWith(basePrefix);
}
function isBlockedRelativePath(relPath) {
    const normalized = String(relPath || '').replace(/\\/g, '/');
    const segs = normalized.split('/').filter(Boolean);
    if (segs.some((seg) => seg === '..' || (seg.startsWith('.') && seg !== '.') || seg.endsWith('.') || seg.endsWith(' ') || WINDOWS_RESERVED_RE.test(seg))) {
        return true;
    }
    if (segs[0] && segs[0].toLowerCase() === 'scripts') return true;
    if (/\.(?:bat|cmd|ps1|vbs|pyc)$/i.test(normalized)) return true;
    return false;
}
if (isWin) {
    try { process.chdir(path.dirname(process.execPath)); } catch {}
}

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
    '.ico': 'image/x-icon',
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.opus': 'audio/opus',
    '.webm': 'video/webm',
    '.mp4': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.srt': 'text/plain; charset=utf-8',
    '.lrc': 'text/plain; charset=utf-8',
    '.ass': 'text/plain; charset=utf-8',
    '.woff2': 'font/woff2'
};

function streamFd(fd, res, rangeOpts = undefined) {
    if (!res || res.destroyed || res.writableEnded) {
        fs.close(fd, () => {});
        return;
    }
    const stream = fs.createReadStream(null, { fd, autoClose: true, ...rangeOpts });
    const destroyStream = () => {
        if (!stream.destroyed) stream.destroy();
    };
    res.on('close', destroyStream);
    res.on('error', destroyStream);
    stream.on('error', (err) => {
        if (err && !BENIGN_NET_ERROR_CODES.has(err.code)) {
            logServerError('stream', err);
        }
        if (res.destroyed || res.writableEnded) return;
        if (!res.headersSent) {
            res.writeHead(500, SECURITY_HEADERS);
            res.end();
        } else {
            res.destroy();
        }
    });
    stream.pipe(res);
}

const server = http.createServer((req, res) => {
    req.on('error', (err) => {
        if (err && !BENIGN_NET_ERROR_CODES.has(err.code)) logServerError('req', err);
    });
    res.on('error', (err) => {
        if (err && !BENIGN_NET_ERROR_CODES.has(err.code)) logServerError('res', err);
    });
    try {
    const reqHost = String(req.headers.host || '').trim().toLowerCase();
    if (!ALLOWED_HOSTS.has(reqHost)) {
        res.writeHead(403, SECURITY_HEADERS);
        return res.end();
    }
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    const secFetchMode = String(req.headers['sec-fetch-mode'] || '').trim().toLowerCase();
    const secFetchDest = String(req.headers['sec-fetch-dest'] || '').trim().toLowerCase();
    const isTopLevelNav = req.method === 'GET' && secFetchMode === 'navigate' && secFetchDest === 'document';
    const qIdx = (req.url || '/').indexOf('?');
    const rawUrlPath = qIdx === -1 ? (req.url || '/') : (req.url || '/').slice(0, qIdx);
    if (secFetchSite === 'cross-site' && !isTopLevelNav && !isAllowedBridgeOrigin(req, rawUrlPath)) {
        res.writeHead(403, SECURITY_HEADERS);
        return res.end();
    }
    if ((req.url || '').length > MAX_URL_LENGTH) {
        res.writeHead(414, SECURITY_HEADERS);
        return res.end();
    }
    if (/[\x00-\x1f\x7f]/.test(req.url || '')) {
        res.writeHead(400, SECURITY_HEADERS);
        return res.end();
    }
    const rawUrlQuery = qIdx === -1 ? '' : (req.url || '/').slice(qIdx + 1);
    let apiReqPath = '/';
    try {
        apiReqPath = decodeURIComponent(rawUrlPath).replace(/\\/g, '/').replace(/\/{2,}/g, '/');
    } catch {
        res.writeHead(400, SECURITY_HEADERS);
        return res.end();
    }
    if (apiReqPath.includes('\0')) {
        res.writeHead(400, SECURITY_HEADERS);
        return res.end();
    }
    if (apiReqPath.startsWith('/api/custom/') || apiReqPath.startsWith('/api/builtin/') || apiReqPath.startsWith('/api/local/')) {
        return handleCustomApiRequest(req, res, apiReqPath, rawUrlQuery);
    }
    if (req.headers.origin !== undefined) {
        const reqOrigin = String(req.headers.origin).trim().toLowerCase();
        if (!ALLOWED_ORIGINS.has(reqOrigin)) {
            res.writeHead(403, SECURITY_HEADERS);
            return res.end();
        }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'GET, HEAD' });
        return res.end();
    }
    if (req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] || 0) > 0) {
        res.writeHead(400, SECURITY_HEADERS);
        return res.end();
    }
    const isHead = req.method === 'HEAD';
    let reqPath = '/';
    try {
        reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch {
        res.writeHead(400, SECURITY_HEADERS);
        return res.end();
    }
    if (reqPath.includes('\0')) {
        res.writeHead(400, SECURITY_HEADERS);
        return res.end();
    }
    reqPath = reqPath.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
    if (reqPath === '/') reqPath = '/index.html';
    if (reqPath.toLowerCase() === '/favicon.ico') {
        res.writeHead(204, {
            ...SECURITY_HEADERS,
            'Cache-Control': 'no-cache',
            'X-SongPlayer-Server': '1'
        });
        return res.end();
    }
    if (reqPath.toLowerCase() === '/local_config.json') {
        fs.lstat(configPath, (stErr, st) => {
            if (res.destroyed || res.writableEnded) return;
            const sendCfg = (body) => {
                if (res.destroyed || res.writableEnded) return;
                res.writeHead(200, {
                    ...SECURITY_HEADERS,
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'no-cache',
                    'X-SongPlayer-Server': '1',
                    'X-SongPlayer-Disk-Api': '1',
                    'X-SongPlayer-Api-Token': API_TOKEN,
                    'Content-Length': Buffer.byteLength(body)
                });
                res.end(isHead ? undefined : body);
            };
            if (stErr || st.isSymbolicLink() || !st.isFile() || st.size > MAX_CONFIG_BYTES) {
                return sendCfg('{}');
            }
            fs.open(configPath, 'r', (openErr, fd) => {
                if (openErr) return sendCfg('{}');
                fs.fstat(fd, (fstErr, fst) => {
                    if (fstErr || !fst.isFile() || fst.size > MAX_CONFIG_BYTES) {
                        fs.close(fd, () => {});
                        return sendCfg('{}');
                    }
                    const buf = Buffer.alloc(fst.size);
                    fs.read(fd, buf, 0, fst.size, 0, (readErr, bytesRead) => {
                        fs.close(fd, () => {});
                        if (readErr) return sendCfg('{}');
                        const cfgData = buf.slice(0, bytesRead).toString('utf8');
                        let body = '{}';
                        if (cfgData && cfgData.trim()) {
                            try {
                                JSON.parse(cfgData);
                                body = cfgData;
                            } catch {
                                body = '{}';
                            }
                        }
                        sendCfg(body);
                    });
                });
            });
        });
        return;
    }

    if (reqPath.toLowerCase() === '/custom_manifest.json') {
        const manifestBody = JSON.stringify(enrichManifestHashesForRead(readCustomManifestSync()));
        res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-SongPlayer-Server': '1',
            'X-SongPlayer-Disk-Api': '1',
            'X-SongPlayer-Api-Token': API_TOKEN,
            'Content-Length': Buffer.byteLength(manifestBody)
        });
        return res.end(isHead ? undefined : manifestBody);
    }

    if (/[:*?"<>|]/.test(reqPath) || isBlockedRelativePath(reqPath)) {
        res.writeHead(403, SECURITY_HEADERS);
        return res.end();
    }

    const filePath = path.resolve(root, '.' + reqPath);
    if (!isPathInsideRoot(filePath, root, rootPrefix)) {
        res.writeHead(403, SECURITY_HEADERS);
        return res.end();
    }

    const realpathFn = fs.realpath.native || fs.realpath;
    realpathFn(filePath, (rpErr, realFile) => {
        if (res.destroyed || res.writableEnded) return;
        if (rpErr) {
            res.writeHead(404, SECURITY_HEADERS);
            return res.end();
        }
        if (!isPathInsideRoot(realFile, realRoot, realRootPrefix)) {
            res.writeHead(403, SECURITY_HEADERS);
            return res.end();
        }
        const relReal = path.relative(realRoot, realFile);
        if (isBlockedRelativePath(relReal)) {
            res.writeHead(403, SECURITY_HEADERS);
            return res.end();
        }
        fs.open(realFile, 'r', (openErr, fd) => {
            if (res.destroyed || res.writableEnded) {
                if (!openErr) fs.close(fd, () => {});
                return;
            }
            if (openErr) {
                res.writeHead(404, SECURITY_HEADERS);
                return res.end();
            }
            fs.fstat(fd, (err, stats) => {
                if (res.destroyed || res.writableEnded) {
                    fs.close(fd, () => {});
                    return;
                }
                if (err || !stats.isFile()) {
                    fs.close(fd, () => {});
                    res.writeHead(404, SECURITY_HEADERS);
                    return res.end();
                }
                const ext = path.extname(realFile).toLowerCase();
                if (!Object.prototype.hasOwnProperty.call(MIME_TYPES, ext)) {
                    fs.close(fd, () => {});
                    res.writeHead(403, SECURITY_HEADERS);
                    return res.end();
                }
                const contentType = MIME_TYPES[ext];
                const extraHeaders = ext === '.html' ? { 'Content-Security-Policy': HTML_CSP } : {};
                const total = stats.size;
                const rawRange = req.headers.range;
                const hasIfRange = req.headers['if-range'] !== undefined;
                const rangeStr = rawRange !== undefined ? String(rawRange).trim() : '';
                const isSingleRange = !isHead && !hasIfRange && Boolean(rangeStr) && !rangeStr.includes(',') && /^bytes=/i.test(rangeStr);

                if (isSingleRange) {
                    if (rangeStr.length > 64) {
                        fs.close(fd, () => {});
                        res.writeHead(416, { ...SECURITY_HEADERS, 'Content-Range': 'bytes */' + total });
                        return res.end();
                    }
                    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeStr);
                    if (!match || total === 0 || (!match[1] && !match[2])) {
                        fs.close(fd, () => {});
                        res.writeHead(416, { ...SECURITY_HEADERS, 'Content-Range': 'bytes */' + total });
                        return res.end();
                    }
                    let start = 0;
                    let end = total - 1;
                    if (!match[1]) {
                        const suffixStr = match[2];
                        if (!suffixStr || /^0+$/.test(suffixStr)) {
                            fs.close(fd, () => {});
                            res.writeHead(416, { ...SECURITY_HEADERS, 'Content-Range': 'bytes */' + total });
                            return res.end();
                        }
                        const suffixLen = Number(suffixStr);
                        start = Number.isSafeInteger(suffixLen) ? Math.max(0, total - suffixLen) : 0;
                    } else {
                        start = Number(match[1]);
                        if (match[2]) end = Math.min(Number(match[2]), total - 1);
                    }
                    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start < 0 || start >= total) {
                        fs.close(fd, () => {});
                        res.writeHead(416, { ...SECURITY_HEADERS, 'Content-Range': 'bytes */' + total });
                        return res.end();
                    }
                    res.writeHead(206, {
                        ...SECURITY_HEADERS,
                        ...extraHeaders,
                        'Content-Range': 'bytes ' + start + '-' + end + '/' + total,
                        'Accept-Ranges': 'bytes',
                        'Cache-Control': 'no-cache',
                        'X-SongPlayer-Server': '1',
                        'Content-Length': end - start + 1,
                        'Content-Type': contentType
                    });
                    streamFd(fd, res, { start, end });
                } else {
                    res.writeHead(200, {
                        ...SECURITY_HEADERS,
                        ...extraHeaders,
                        'Accept-Ranges': 'bytes',
                        'Cache-Control': 'no-cache',
                        'X-SongPlayer-Server': '1',
                        'Content-Length': total,
                        'Content-Type': contentType
                    });
                    if (isHead || total === 0) {
                        fs.close(fd, () => {});
                        return res.end();
                    }
                    streamFd(fd, res, { start: 0, end: total - 1 });
                }
            });
        });
    });
    } catch (err) {
        logServerError('http.dispatch', err, (req.method || '') + ' ' + String(req.url || '').split('?')[0].slice(0, 80));
        if (!res.destroyed && !res.writableEnded) {
            if (!res.headersSent) {
                res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
            }
            res.end(JSON.stringify({ ok: false, error: 'internal_error' }));
        }
    }
});

server.on('clientError', (err, socket) => {
    if (!socket || socket.destroyed) return;
    if (err && err.code === 'ECONNRESET') {
        socket.destroy();
        return;
    }
    if (socket.writable) {
        socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n', () => {
            if (!socket.destroyed) socket.destroy();
        });
    } else {
        socket.destroy();
    }
});

server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
        process.exit(0);
    }
    logServerError('listen', err);
    process.exit(1);
});

server.headersTimeout = 10000;
server.requestTimeout = 300000;
server.keepAliveTimeout = 5000;
server.maxHeadersCount = 64;
server.maxConnections = 64;

process.on('unhandledRejection', (reason) => {
    logServerError('unhandledRejection', reason);
});
process.on('uncaughtException', (err) => {
    logServerError('uncaughtException', err);
    try { server.close(); } catch {}
    process.exit(1);
});

const bridgeTokenDirs = [];
const bridgeTokenDirSeen = new Set();
const addBridgeTokenDir = (dirPath) => {
    if (!dirPath) return;
    try {
        const resolved = fs.realpathSync(dirPath);
        const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
        if (!bridgeTokenDirSeen.has(key)) {
            bridgeTokenDirSeen.add(key);
            bridgeTokenDirs.push(resolved);
        }
    } catch {}
};
addBridgeTokenDir(realRoot);
addBridgeTokenDir(path.resolve(__dirname, '..'));
const bridgeTokenFilePaths = bridgeTokenDirs.map((dir) => path.join(dir, '.sp_bridge_token.js'));
const ownedBridgeTokenPaths = [];
const cleanupBridgeTokenFile = () => {
    if (ownedBridgeTokenPaths.length === 0) return;
    const toRemove = ownedBridgeTokenPaths.splice(0, ownedBridgeTokenPaths.length);
    for (const filePath of toRemove) {
        try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
    }
};
process.on('exit', cleanupBridgeTokenFile);
process.on('SIGINT', () => { cleanupBridgeTokenFile(); process.exit(0); });
process.on('SIGTERM', () => { cleanupBridgeTokenFile(); process.exit(0); });

server.listen(port, host, () => {
    const tokenJs = `window.__SP_BRIDGE_TOKEN = ${JSON.stringify(BRIDGE_TOKEN)};\n`;
    for (const filePath of bridgeTokenFilePaths) {
        try {
            fs.writeFileSync(filePath, tokenJs, { encoding: 'utf8', mode: 0o600 });
            ownedBridgeTokenPaths.push(filePath);
        } catch {}
    }
    for (const dirName of Object.keys(MEDIA_DIRS_EXTS)) {
        try {
            const dPath = path.join(realRoot, dirName);
            if (fs.existsSync(dPath)) {
                for (const entry of fs.readdirSync(dPath)) {
                    if (/^\.upload_[0-9a-f]+\.tmp$/i.test(entry)) {
                        try { fs.unlinkSync(path.join(dPath, entry)); } catch {}
                    }
                }
            }
        } catch {}
    }
});

if (process.env.SONGPLAYER_DISABLE_AUTOCLEAN !== '1') {
    const rawWatchMs = Number(process.env.SONGPLAYER_WATCH_MS || 5000);
    const WATCH_INTERVAL_MS = (Number.isFinite(rawWatchMs) && rawWatchMs >= 100) ? rawWatchMs : 5000;
    let missingCount = 0;
    const watchTimer = setInterval(() => {
        if (fs.existsSync(__filename) && fs.existsSync(realRoot)) {
            missingCount = 0;
            return;
        }
        missingCount++;
        if (missingCount < 2) return;
        clearInterval(watchTimer);
        if (process.platform === 'win32') {
            try {
                const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
                const startupDir = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
                for (const name of ['SongPlayerWallpaper_LocalServer.lnk', 'SongPlayerWallpaper_LocalServer.vbs']) {
                    const p = path.join(startupDir, name);
                    if (fs.existsSync(p)) fs.unlinkSync(p);
                }
            } catch {}
            if (process.env.SONGPLAYER_SKIP_SCHTASKS !== '1') {
                try {
                    execFileSync(SCHTASKS_EXE, ['/delete', '/tn', 'SongPlayerWallpaper_LocalServer', '/f'], { stdio: 'ignore' });
                } catch {}
            }
        }
        const forceExitTimer = setTimeout(() => process.exit(0), 500);
        if (typeof forceExitTimer.unref === 'function') forceExitTimer.unref();
        try {
            server.close(() => process.exit(0));
        } catch {
            process.exit(0);
        }
    }, WATCH_INTERVAL_MS);
    if (typeof watchTimer.unref === 'function') watchTimer.unref();
}
