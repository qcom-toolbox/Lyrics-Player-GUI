const lyricsTarget = document.getElementById('lyrics-target');
const bgImage = document.getElementById('bg-image');
const bgOverlay = document.getElementById('bg-overlay');
const bgInput = document.getElementById('bg-input');
const hostInput = document.getElementById('host-input');
const portInput = document.getElementById('port-input');
const syncOffsetInput = document.getElementById('sync-offset-input');
const debugToggle = document.getElementById('debug-toggle');
const debugTerminal = document.getElementById('debug-terminal');
const jsonViewer = document.getElementById('json-viewer');
const controlsPanel = document.querySelector('.controls-panel');
const manualLrcInput = document.getElementById('manual-lrc-input');

const LRCLIB_HEADERS = { 'User-Agent': 'PearLyrics/1.0.0 (https://github.com/pear-lyrics-overlay)' };
const API_POLL_MS = 150;
const API_POLL_WS_MS = 2000;
const PEAR_WS_RECONNECT_MS = 3000;
const TIMING_OFFSET_STORAGE_KEY = 'pear-lyrics-timing-lead';
const HOST_STORAGE_KEY = 'pear-api-host';
const DEFAULT_LYRICS_LEAD_SEC = 1;
const LYRICS_CACHE_STORAGE_KEY = 'pear-lyrics-cache-v1';
const LYRICS_CACHE_MAX_ENTRIES = 80;
const ART_CACHE_STORAGE_KEY = 'pear-art-cache-v1';
const ART_CACHE_MAX_ENTRIES = 60;
const ART_MAX_BLOB_BYTES = 280000;

const maxLineInput = document.getElementById('max-line-input');
const MAX_LINE_STORAGE_KEY = 'pear-lyrics-max-line';

// Longest a line may stay on screen, in ms (0 = no limit). Its words are
// spread over at most this long, then the music-note icon takes over.
function loadMaxLineMs() {
    const sec = parseFloat(localStorage.getItem(MAX_LINE_STORAGE_KEY));
    return Number.isNaN(sec) || sec < 0 ? 0 : sec * 1000;
}

let maxLineMs = loadMaxLineMs();
maxLineInput.value = String(maxLineMs / 1000);
maxLineInput.addEventListener('input', () => {
    const sec = parseFloat(maxLineInput.value);
    maxLineMs = Number.isNaN(sec) || sec < 0 ? 0 : sec * 1000;
    localStorage.setItem(MAX_LINE_STORAGE_KEY, String(maxLineMs / 1000));
    currentLineIndex = -1; // force re-render on next tick
});

const noteDelayInput = document.getElementById('note-delay-input');
const noteDelayGroup = document.getElementById('note-delay-group');
const NOTE_DELAY_STORAGE_KEY = 'pear-lyrics-note-delay';

const DEFAULT_NOTE_DELAY_SEC = 1.5;

// How long the text stays up once a line is done — its words finished
// before a long instrumental gap, or its max line time ran out — before the
// music-note icon replaces it (0 = right away).
function loadNoteDelayMs() {
    const stored = localStorage.getItem(NOTE_DELAY_STORAGE_KEY);
    const sec = stored == null ? DEFAULT_NOTE_DELAY_SEC : parseFloat(stored);
    return Number.isNaN(sec) || sec < 0 ? DEFAULT_NOTE_DELAY_SEC * 1000 : sec * 1000;
}

let noteDelayMs = loadNoteDelayMs();
noteDelayInput.value = String(noteDelayMs / 1000);
noteDelayInput.addEventListener('input', () => {
    const sec = parseFloat(noteDelayInput.value);
    noteDelayMs = Number.isNaN(sec) || sec < 0 ? 0 : sec * 1000;
    localStorage.setItem(NOTE_DELAY_STORAGE_KEY, String(noteDelayMs / 1000));
    currentLineIndex = -1; // force re-render on next tick
});

const holdLineToggle = document.getElementById('hold-line-toggle');
const HOLD_LINE_STORAGE_KEY = 'pear-lyrics-hold-line';

// Keep a line's text up until the next line, instead of swapping it for the
// music-note icon when its max time (or a long instrumental gap) runs out.
let holdLine = localStorage.getItem(HOLD_LINE_STORAGE_KEY) === 'true';
holdLineToggle.checked = holdLine;
holdLineToggle.addEventListener('change', () => {
    holdLine = holdLineToggle.checked;
    localStorage.setItem(HOLD_LINE_STORAGE_KEY, String(holdLine));
    updateNoteDelayAvailability();
    currentLineIndex = -1; // force re-render on next tick
});

const endEarlyInput = document.getElementById('end-early-input');
const END_EARLY_STORAGE_KEY = 'pear-lyrics-end-early';

// Cut this much off the end of every line's time: its words play faster and
// the text fades out before the next line starts (0 = off).
function loadEndEarlyMs() {
    const sec = parseFloat(localStorage.getItem(END_EARLY_STORAGE_KEY));
    return Number.isNaN(sec) || sec < 0 ? 0 : sec * 1000;
}

let endEarlyMs = loadEndEarlyMs();
endEarlyInput.value = String(endEarlyMs / 1000);
endEarlyInput.addEventListener('input', () => {
    const sec = parseFloat(endEarlyInput.value);
    endEarlyMs = Number.isNaN(sec) || sec < 0 ? 0 : sec * 1000;
    localStorage.setItem(END_EARLY_STORAGE_KEY, String(endEarlyMs / 1000));
    currentLineIndex = -1; // force re-render on next tick
});

// Holding the text until the next line means the music note never shows, so
// the note delay has nothing to do — grey it out.
function updateNoteDelayAvailability() {
    const usable = !holdLine;
    noteDelayInput.disabled = !usable;
    noteDelayGroup.classList.toggle('control-group--disabled', !usable);
}

updateNoteDelayAvailability();

const noLyricsNoteToggle = document.getElementById('no-lyrics-note-toggle');
const NO_LYRICS_NOTE_STORAGE_KEY = 'pear-lyrics-no-lyrics-note';

// Show the music note instead of a text message while lyrics are being
// searched for or when none exist.
let noLyricsNote = localStorage.getItem(NO_LYRICS_NOTE_STORAGE_KEY) === 'true';
noLyricsNoteToggle.checked = noLyricsNote;
noLyricsNoteToggle.addEventListener('change', () => {
    noLyricsNote = noLyricsNoteToggle.checked;
    localStorage.setItem(NO_LYRICS_NOTE_STORAGE_KEY, String(noLyricsNote));
    currentLineIndex = -1; // force re-render on next tick
});

// The note is re-requested on every player poll, so only rebuild it when
// it isn't already up — otherwise its entrance animation would restart.
function showNoLyricsNote() {
    if (lyricsTarget.querySelector('.instrumental-icon[data-no-lyrics]')) return;
    showInstrumentalIcon(-3);
    lyricsTarget.firstElementChild.dataset.noLyrics = '';
}

// The line under the option in the panel saying whether the current
// track's lyrics were found.
const lyricsStatusEl = document.getElementById('lyrics-status');
const LYRICS_STATUS_TEXT = {
    waiting: 'Waiting for the player…',
    searching: 'Searching for lyrics…',
    found: 'Lyrics found',
    none: 'No lyrics found for this track',
};

function setLyricsStatus(status) {
    if (lyricsStatusEl.dataset.status === status) return;
    lyricsStatusEl.dataset.status = status;
    lyricsStatusEl.textContent = LYRICS_STATUS_TEXT[status];
}

const lyricModeSelect = document.getElementById('lyric-mode-select');
const LYRIC_MODE_STORAGE_KEY = 'pear-lyrics-mode';

function loadLyricMode() {
    return localStorage.getItem(LYRIC_MODE_STORAGE_KEY) || 'word-by-word';
}

let lyricMode = loadLyricMode();
lyricModeSelect.value = lyricMode;
lyricModeSelect.addEventListener('change', () => {
    lyricMode = lyricModeSelect.value;
    localStorage.setItem(LYRIC_MODE_STORAGE_KEY, lyricMode);
    updateSidewaysVisibility();
    currentLineIndex = -1; // force re-render on next tick
});

// Instagram Block: the share of lines (with 2+ rows) that run one row
// sideways along the block's edge.
const sidewaysGroup = document.getElementById('sideways-group');
const sidewaysSlider = document.getElementById('sideways-slider');
const sidewaysValueEl = document.getElementById('sideways-value');
const SIDEWAYS_STORAGE_KEY = 'pear-lyrics-sideways';

function loadSidewaysPercent() {
    const pct = Number(localStorage.getItem(SIDEWAYS_STORAGE_KEY));
    return localStorage.getItem(SIDEWAYS_STORAGE_KEY) === null || Number.isNaN(pct)
        ? 55
        : Math.max(0, Math.min(100, pct));
}

let sidewaysChance = loadSidewaysPercent() / 100;
sidewaysSlider.value = String(Math.round(sidewaysChance * 100));
sidewaysValueEl.textContent = `${sidewaysSlider.value}%`;

function updateSidewaysVisibility() {
    sidewaysGroup.classList.toggle('hidden', lyricMode !== 'instagram');
}
updateSidewaysVisibility();

sidewaysSlider.addEventListener('input', () => {
    sidewaysChance = Number(sidewaysSlider.value) / 100;
    sidewaysValueEl.textContent = `${sidewaysSlider.value}%`;
    localStorage.setItem(SIDEWAYS_STORAGE_KEY, sidewaysSlider.value);
});
// Re-lay the current line once the slider is let go, so the change shows.
sidewaysSlider.addEventListener('change', () => {
    currentLineIndex = -1;
});

const commaBreakToggle = document.getElementById('comma-break-toggle');
const COMMA_BREAK_STORAGE_KEY = 'pear-lyrics-comma-break';

let commaBreak = localStorage.getItem(COMMA_BREAK_STORAGE_KEY) === 'true';
commaBreakToggle.checked = commaBreak;
commaBreakToggle.addEventListener('change', () => {
    commaBreak = commaBreakToggle.checked;
    localStorage.setItem(COMMA_BREAK_STORAGE_KEY, String(commaBreak));
    currentLineIndex = -1; // force re-render on next tick
});

const lyricThemeSelect = document.getElementById('lyric-theme-select');
const LYRIC_THEME_STORAGE_KEY = 'pear-lyrics-theme';

function loadLyricTheme() {
    return localStorage.getItem(LYRIC_THEME_STORAGE_KEY) || 'melancholic';
}

let lyricTheme = loadLyricTheme();
lyricThemeSelect.value = lyricTheme;
document.body.dataset.lyricTheme = lyricTheme;
lyricThemeSelect.addEventListener('change', () => {
    lyricTheme = lyricThemeSelect.value;
    localStorage.setItem(LYRIC_THEME_STORAGE_KEY, lyricTheme);
    document.body.dataset.lyricTheme = lyricTheme;
    currentLineIndex = -1; // force re-render on next tick
});

let currentHost = loadApiHost();
let currentPort = portInput.value || '26538';
let currentTrackId = '';
let cachedLyrics = null;
let currentLineIndex = -1;
let isFetchingFallback = false;
let fallbackFailed = false;
let lastPlayerState = null;
let lastSyncWallTime = 0;
let lyricsLeadMs = loadLyricsLeadMs();
let sessionCustomBackground = null;
let currentBackgroundKey = '';
let pearWs = null;
let pearWsConnected = false;
let pearPollTimer = null;
let lastLyricsSource = '';
let lastTrackState = null;
const MANUAL_LRC_SOURCE = 'manual lrc';
let wbwTimers = [];
let wbwLineIndex = -1;
const lyricsCacheMemory = loadLyricsCacheFromStorage();
const artCacheMemory = loadArtCacheFromStorage();

function loadApiHost() {
    return localStorage.getItem(HOST_STORAGE_KEY) || '127.0.0.1';
}

function normalizeApiHost(raw) {
    let host = String(raw || '').trim();
    host = host.replace(/^https?:\/\//i, '');
    host = host.replace(/\/.*$/, '');
    return host || '127.0.0.1';
}

function getApiBaseUrl() {
    return `http://${currentHost}:${currentPort}`;
}

function applyConnectionSettings() {
    currentHost = normalizeApiHost(hostInput.value);
    const portVal = portInput.value.trim();
    if (portVal && !Number.isNaN(portVal)) {
        currentPort = portVal;
    }
    localStorage.setItem(HOST_STORAGE_KEY, currentHost);
    resetState();
    connectPearWebSocket();
}

hostInput.value = currentHost;
hostInput.addEventListener('input', applyConnectionSettings);

function loadLyricsLeadMs() {
    const stored = localStorage.getItem(TIMING_OFFSET_STORAGE_KEY);
    const sec = stored != null ? parseFloat(stored) : DEFAULT_LYRICS_LEAD_SEC;
    return Number.isNaN(sec) ? DEFAULT_LYRICS_LEAD_SEC * 1000 : sec * 1000;
}

function getSyncMs(progressMs) {
    return Math.max(0, progressMs + lyricsLeadMs);
}

syncOffsetInput.value = String(lyricsLeadMs / 1000);
syncOffsetInput.addEventListener('input', () => {
    const sec = parseFloat(syncOffsetInput.value);
    lyricsLeadMs = Number.isNaN(sec) ? 0 : sec * 1000;
    localStorage.setItem(TIMING_OFFSET_STORAGE_KEY, String(sec));
    currentLineIndex = -1;
});

function loadArtCacheFromStorage() {
    try {
        const raw = localStorage.getItem(ART_CACHE_STORAGE_KEY);
        return raw ? new Map(Object.entries(JSON.parse(raw))) : new Map();
    } catch {
        return new Map();
    }
}

function persistArtCache() {
    try {
        localStorage.setItem(
            ART_CACHE_STORAGE_KEY,
            JSON.stringify(Object.fromEntries(artCacheMemory))
        );
    } catch (err) {
        console.warn('Art cache save failed:', err);
    }
}

function loadLyricsCacheFromStorage() {
    try {
        const raw = localStorage.getItem(LYRICS_CACHE_STORAGE_KEY);
        return raw ? new Map(Object.entries(JSON.parse(raw))) : new Map();
    } catch {
        return new Map();
    }
}

function persistLyricsCache() {
    try {
        localStorage.setItem(
            LYRICS_CACHE_STORAGE_KEY,
            JSON.stringify(Object.fromEntries(lyricsCacheMemory))
        );
    } catch (err) {
        console.warn('Lyrics cache save failed:', err);
    }
}

function buildCacheKey(state) {
    if (state.videoId) return `vid:${state.videoId}`;
    const title = normalizeTrackTitle(state.title);
    const artist = normalizeArtistName(state.artist);
    const duration = getTrackDurationSec(state);
    return `meta:${title}|${artist}|${duration || 0}`;
}

function lineTimeMs(line) {
    if (line.time != null && !Number.isNaN(Number(line.time))) return Number(line.time);
    if (line.start != null && !Number.isNaN(Number(line.start))) return Number(line.start);
    if (line.timeInMs != null && !Number.isNaN(Number(line.timeInMs))) return Number(line.timeInMs);
    const cue = line.cueRange?.startTimeMilliseconds ?? line.startTimeMilliseconds;
    if (cue != null) return parseInt(cue, 10);
    return 0;
}

function normalizeLinesForStorage(lines) {
    return lines
        .map((line) => ({
            time: lineTimeMs(line),
            text: String(line.text || line.words || line.line || line.lyricLine || '').trim(),
        }))
        .filter((line) => line.text)
        .sort((a, b) => a.time - b.time);
}

function getLyricsFromCache(state) {
    const key = buildCacheKey(state);
    const entry = lyricsCacheMemory.get(key);
    if (!entry?.lines?.length) return null;
    return entry.lines;
}

function saveLyricsToCache(state, lines, source) {
    const key = buildCacheKey(state);
    // A manually loaded .lrc always wins: an online result for the same key
    // must not evict the user's own lyrics track.
    if (lyricsCacheMemory.get(key)?.source === MANUAL_LRC_SOURCE && source !== MANUAL_LRC_SOURCE) {
        return;
    }
    const normalized = normalizeLinesForStorage(lines);
    if (!normalized.length) return;

    lyricsCacheMemory.set(key, {
        lines: normalized,
        source,
        title: state.title || '',
        artist: state.artist || '',
        savedAt: Date.now(),
    });

    if (lyricsCacheMemory.size > LYRICS_CACHE_MAX_ENTRIES) {
        const oldestKey = [...lyricsCacheMemory.entries()]
            .sort((a, b) => (a[1].savedAt || 0) - (b[1].savedAt || 0))[0]?.[0];
        if (oldestKey) lyricsCacheMemory.delete(oldestKey);
    }

    persistLyricsCache();
}

function applyLyrics(lines, state, source) {
    cachedLyrics = normalizeLinesForStorage(lines);
    lastLyricsSource = source;
    resetPlaybackState();
    saveLyricsToCache(state, cachedLyrics, source);
}

function extractCoverUrl(state) {
    const candidates = [
        state.imageSrc,
        state.cover,
        state.coverArt,
        state.albumCover,
        state.thumbnail,
        state.artwork,
    ];
    for (const value of candidates) {
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    if (state.videoId) {
        return `https://i.ytimg.com/vi/${state.videoId}/maxresdefault.jpg`;
    }
    return null;
}

function applyBackgroundImage(url) {
    if (!url) return;
    bgImage.style.backgroundImage = `url(${JSON.stringify(url)})`;
    extractAndApplyAlbumColor(url);
}

// --- Lyric text color driven by the album art -------------------------
// Sample the cover's dominant hue/saturation, then rebuild the lyric text
// gradients from it. Lightness is always clamped into a range that stays
// legible against the dark, blurred background, regardless of how dark or
// saturated the source artwork is.
function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s = Math.max(0, Math.min(1, s));
    l = Math.max(0, Math.min(1, l));
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [
        Math.round((r + m) * 255),
        Math.round((g + m) * 255),
        Math.round((b + m) * 255),
    ];
}

function rgbToHex([r, g, b]) {
    return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
}

function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    let h = 0;
    let s = 0;
    if (d !== 0) {
        s = d / (1 - Math.abs(2 * l - 1));
        switch (max) {
            case r: h = 60 * (((g - b) / d) % 6); break;
            case g: h = 60 * ((b - r) / d + 2); break;
            case b: h = 60 * ((r - g) / d + 4); break;
        }
    }
    if (h < 0) h += 360;
    return [h, s, l];
}

function sampleDominantHueSat(imgEl) {
    try {
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(imgEl, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] < 200) continue; // skip transparent pixels
            r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
        }
        if (!n) return null;
        const [h, s] = rgbToHsl(r / n, g / n, b / n);
        return { h, s };
    } catch {
        // Canvas is tainted (cross-origin image without CORS headers) —
        // silently fall back to the default palette already in the CSS.
        return null;
    }
}

function clampSat(s, min, max) {
    return Math.min(max, Math.max(min, s));
}

function setAlbumPalette(h, s) {
    const root = document.documentElement.style;

    // Melancholic theme: mostly light/near-white stops so the gradient stays
    // readable, with a deeper accent stop floored at 32% lightness so it
    // never gets close to the background's own darkness.
    const m1 = hslToRgb(h, clampSat(s, 0, 0.35) * 0.15, 0.95);
    const m2 = hslToRgb(h, clampSat(s, 0.3, 0.8), 0.64);
    const m3 = hslToRgb(h, clampSat(s, 0.3, 0.65), 0.32);
    const m4 = hslToRgb(h, clampSat(s, 0.25, 0.6), 0.8);
    root.setProperty('--alb-m-1', rgbToHex(m1));
    root.setProperty('--alb-m-2', rgbToHex(m2));
    root.setProperty('--alb-m-3', rgbToHex(m3));
    root.setProperty('--alb-m-4', rgbToHex(m4));
    root.setProperty('--alb-m-glow', m2.join(', '));
    root.setProperty('--alb-m-glow-deep', m3.join(', '));

    // Vivid theme: kept bright/pastel throughout (lightness never drops
    // below ~76%) to match its punchier, high-contrast look.
    const v1 = hslToRgb(h, clampSat(s, 0, 0.3) * 0.3, 0.97);
    const v2 = hslToRgb(h, clampSat(s, 0.35, 0.85), 0.76);
    const v3 = hslToRgb(h + 35, clampSat(s, 0.3, 0.7), 0.85);
    const v4 = hslToRgb(h, clampSat(s, 0.3, 0.7), 0.82);
    root.setProperty('--alb-v-1', rgbToHex(v1));
    root.setProperty('--alb-v-2', rgbToHex(v2));
    root.setProperty('--alb-v-3', rgbToHex(v3));
    root.setProperty('--alb-v-4', rgbToHex(v4));
    root.setProperty('--alb-v-glow', v2.join(', '));

    cavaColors = { melancholic: [m4, m3], vivid: [v2, v3] };
}

function extractAndApplyAlbumColor(url) {
    if (!url) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
        const result = sampleDominantHueSat(img);
        if (result) setAlbumPalette(result.h, result.s);
    };
    img.src = url;
}

// Toggling this class only visibly pulses the background under the "vivid"
// theme (see body[data-lyric-theme="vivid"] rules in style.css) — melancholic
// keeps just the slow continuous drift, so this is safe to always call.
function pulseBackground() {
    [bgImage, bgOverlay].forEach((el) => {
        el.classList.remove('bg-pulse');
        // Force reflow so the animation restarts even if it's still mid-pulse
        void el.offsetWidth;
        el.classList.add('bg-pulse');
    });
}

// --- Uptempo mode ----------------------------------------------------------
// Captures live audio (system loopback on Windows, any input device
// elsewhere), draws a cava-style spectrum between the background and the
// lyrics, and detects kicks/snares to drive the --kick / --snare / --bass CSS
// envelopes that make the background, bars and lyrics bounce.
const uptempoToggle = document.getElementById('uptempo-toggle');
const audioSourceGroup = document.getElementById('audio-source-group');
const audioSourceSelect = document.getElementById('audio-source-select');
const uptempoStatus = document.getElementById('uptempo-status');
const cavaCanvas = document.getElementById('cava-canvas');
const cavaCtx = cavaCanvas.getContext('2d');
const UPTEMPO_STORAGE_KEY = 'pear-lyrics-uptempo';
const AUDIO_SOURCE_STORAGE_KEY = 'pear-lyrics-audio-source';
const SYSTEM_AUDIO_SOURCE = 'system';
const DEFAULT_INPUT_SOURCE = 'default';
// Loopback capture: Windows, macOS 14.2+ via CoreAudio Tap, and Linux via
// PulseAudio/PipeWire (see main.js).
const IS_LINUX = /linux/i.test(navigator.platform);
// Linux needs the app's PulseAudio/PipeWire helper (see main.js), so only
// when running inside the Electron app.
const SUPPORTS_SYSTEM_AUDIO = /win|mac/i.test(navigator.platform)
    || (IS_LINUX && Boolean(window.pearLyrics?.enableLinuxSystemAudio));
let linuxSystemAudioLabel = null;

// Bars per side — the spectrum is mirrored with the bass in the middle so it
// sits centered under the lyrics.
const CAVA_BARS_PER_SIDE = 40;
const CAVA_MIN_HZ = 40;
const CAVA_MAX_HZ = 14000;
const CAVA_FALL_PER_SEC = 1.4;

// Onset detection: a hit is a jump in band energy well above the recent
// spread of jumps (mean + k·stddev), with a cooldown so one kick isn't
// counted twice.
const ONSET_HISTORY_FRAMES = 45;
const ONSET_SENSITIVITY = 1.6;
const ONSET_MIN_FLUX = 0.03;
const KICK_COOLDOWN_MS = 150;
const SNARE_COOLDOWN_MS = 120;
const KICK_DECAY_SEC = 0.15;
const SNARE_DECAY_SEC = 0.11;

let cavaColors = {
    melancholic: [[206, 185, 227], [77, 59, 110]],
    vivid: [[159, 196, 255], [255, 217, 244]],
};
let uptempo = localStorage.getItem(UPTEMPO_STORAGE_KEY) === 'true';
let audioSource = localStorage.getItem(AUDIO_SOURCE_STORAGE_KEY)
    || (SUPPORTS_SYSTEM_AUDIO ? SYSTEM_AUDIO_SOURCE : DEFAULT_INPUT_SOURCE);
let audioCtx = null;
let audioStream = null;
let cavaAnalyser = null;
let beatAnalyser = null;
let cavaBins = null;
let beatBins = null;
let audioStartToken = 0;
const cavaLevels = new Float32Array(CAVA_BARS_PER_SIDE);
const beat = createBeatState();

function createBeatState() {
    return {
        prevBass: 0, prevMid: 0,
        kickFlux: [], snareFlux: [],
        lastKick: 0, lastSnare: 0,
        kick: 0, snare: 0, bass: 0,
        shakeDir: 1, lastFrame: 0,
    };
}

function setUptempoStatus(message) {
    uptempoStatus.textContent = message;
    uptempoStatus.classList.toggle('hidden', !message);
}

function addAudioSourceOption(value, label) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    audioSourceSelect.appendChild(option);
}

async function populateAudioSources() {
    let inputs = [];
    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId
            && d.deviceId !== 'default' && d.deviceId !== 'communications'
            && d.label !== linuxSystemAudioLabel); // already offered as "System Audio"
    } catch {
        // No device list — the built-in options still work
    }
    audioSourceSelect.innerHTML = '';
    if (SUPPORTS_SYSTEM_AUDIO) addAudioSourceOption(SYSTEM_AUDIO_SOURCE, 'System Audio');
    addAudioSourceOption(DEFAULT_INPUT_SOURCE, 'Default Input');
    inputs.forEach((d, i) => addAudioSourceOption(d.deviceId, d.label || `Input ${i + 1}`));
    // Device labels/ids only show up once mic access is granted, so keep a
    // saved device selected even before it's listed.
    if (![...audioSourceSelect.options].some((o) => o.value === audioSource)) {
        addAudioSourceOption(audioSource, 'Saved Input');
    }
    audioSourceSelect.value = audioSource;
}

// Linux "System Audio": ask the main process for the virtual input it remaps
// from the speakers, then open it like any other input. A freshly created
// source can take a moment to show up in the device list.
async function getLinuxSystemAudioStream() {
    linuxSystemAudioLabel = await window.pearLyrics.enableLinuxSystemAudio();
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    for (let attempt = 0; attempt < 10; attempt++) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!devices.some((d) => d.label)) {
            // Labels stay hidden until the page has opened an input once.
            const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
            probe.getTracks().forEach((track) => track.stop());
            continue;
        }
        const device = devices.find((d) => d.kind === 'audioinput' && d.label === linuxSystemAudioLabel);
        if (device) {
            return navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: device.deviceId } } });
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
    }
    throw new Error(`the ${linuxSystemAudioLabel} input did not appear`);
}

async function getAudioStream(source) {
    if (source === SYSTEM_AUDIO_SOURCE && IS_LINUX) return getLinuxSystemAudioStream();
    if (source === SYSTEM_AUDIO_SOURCE) {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        stream.getVideoTracks().forEach((track) => track.stop());
        const [track] = stream.getAudioTracks();
        if (!track) throw new Error('system audio is not supported on this OS');
        // On macOS a denied "System Audio Recording" permission doesn't
        // error — it hands back a track that's already ended.
        if (track.readyState === 'ended') {
            throw new Error('allow PearLyrics under System Settings → Privacy & Security → Screen & System Audio Recording');
        }
        return stream;
    }
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (source !== DEFAULT_INPUT_SOURCE) audio.deviceId = { exact: source };
    return navigator.mediaDevices.getUserMedia({ audio });
}

async function startAudio() {
    stopAudio();
    const token = audioStartToken;
    setUptempoStatus('Connecting audio…');
    try {
        const stream = await getAudioStream(audioSource);
        if (token !== audioStartToken) {
            stream.getTracks().forEach((track) => track.stop());
            return;
        }
        audioStream = stream;
        audioCtx = new AudioContext();
        const sourceNode = audioCtx.createMediaStreamSource(stream);

        // Smoothed, high-resolution analyser for the bars…
        cavaAnalyser = audioCtx.createAnalyser();
        cavaAnalyser.fftSize = 4096;
        cavaAnalyser.smoothingTimeConstant = 0.55;
        cavaAnalyser.minDecibels = -85;
        cavaAnalyser.maxDecibels = -20;
        // …and an unsmoothed one for beat detection, where smoothing would
        // blunt the transients we're looking for.
        beatAnalyser = audioCtx.createAnalyser();
        beatAnalyser.fftSize = 1024;
        beatAnalyser.smoothingTimeConstant = 0;
        beatAnalyser.minDecibels = -90;
        beatAnalyser.maxDecibels = -15;

        sourceNode.connect(cavaAnalyser);
        sourceNode.connect(beatAnalyser);
        cavaBins = new Uint8Array(cavaAnalyser.frequencyBinCount);
        beatBins = new Uint8Array(beatAnalyser.frequencyBinCount);

        stream.getAudioTracks()[0].addEventListener('ended', () => {
            if (token === audioStartToken) setUptempoStatus('Audio source disconnected');
        });
        setUptempoStatus('');
        populateAudioSources();
    } catch (err) {
        if (token !== audioStartToken) return;
        setUptempoStatus(`Audio unavailable: ${err.message || err.name}`);
    }
}

function stopAudio() {
    audioStartToken++;
    if (audioStream) audioStream.getTracks().forEach((track) => track.stop());
    if (audioCtx) audioCtx.close().catch(() => {});
    audioStream = null;
    audioCtx = null;
    cavaAnalyser = null;
    beatAnalyser = null;
    cavaLevels.fill(0);
    Object.assign(beat, createBeatState());
}

function applyUptempo() {
    document.body.dataset.uptempo = uptempo ? 'on' : 'off';
    audioSourceGroup.classList.toggle('hidden', !uptempo);
    if (uptempo) {
        populateAudioSources();
        startAudio();
    } else {
        stopAudio();
        setUptempoStatus('');
        cavaCtx.clearRect(0, 0, cavaCanvas.width, cavaCanvas.height);
    }
}

uptempoToggle.checked = uptempo;
uptempoToggle.addEventListener('change', () => {
    uptempo = uptempoToggle.checked;
    localStorage.setItem(UPTEMPO_STORAGE_KEY, String(uptempo));
    applyUptempo();
});

audioSourceSelect.addEventListener('change', () => {
    audioSource = audioSourceSelect.value;
    localStorage.setItem(AUDIO_SOURCE_STORAGE_KEY, audioSource);
    if (uptempo) startAudio();
});

function bandLevel(bins, loHz, hiHz, binHz) {
    const lo = Math.max(1, Math.floor(loHz / binHz));
    const hi = Math.min(bins.length, Math.max(lo + 1, Math.ceil(hiHz / binHz)));
    let sum = 0;
    for (let i = lo; i < hi; i++) sum += bins[i];
    return sum / (hi - lo) / 255;
}

function detectOnset(history, flux, level, sinceLastMs, minLevel, cooldownMs) {
    flux = Math.max(0, flux);
    history.push(flux);
    if (history.length > ONSET_HISTORY_FRAMES) history.shift();
    const mean = history.reduce((a, b) => a + b, 0) / history.length;
    const variance = history.reduce((a, b) => a + (b - mean) ** 2, 0) / history.length;
    return flux > mean + ONSET_SENSITIVITY * Math.sqrt(variance)
        && flux > ONSET_MIN_FLUX
        && level > minLevel
        && sinceLastMs > cooldownMs;
}

function detectBeats(now) {
    beatAnalyser.getByteFrequencyData(beatBins);
    const binHz = audioCtx.sampleRate / beatAnalyser.fftSize;
    const bass = bandLevel(beatBins, 40, 150, binHz);
    const mid = bandLevel(beatBins, 1500, 5000, binHz);

    if (detectOnset(beat.kickFlux, bass - beat.prevBass, bass, now - beat.lastKick, 0.2, KICK_COOLDOWN_MS)) {
        beat.lastKick = now;
        beat.kick = 1;
    }
    if (detectOnset(beat.snareFlux, mid - beat.prevMid, mid, now - beat.lastSnare, 0.15, SNARE_COOLDOWN_MS)) {
        beat.lastSnare = now;
        beat.snare = 1;
        beat.shakeDir = -beat.shakeDir;
    }
    beat.prevBass = bass;
    beat.prevMid = mid;
    // Continuous bass swell, floored so a steady low end doesn't leave the
    // background permanently zoomed.
    const swell = Math.max(0, (bass - 0.35) / 0.65);
    beat.bass += (swell - beat.bass) * 0.2;
}

function drawCava(dt) {
    const dpr = window.devicePixelRatio || 1;
    const w = cavaCanvas.clientWidth;
    const h = cavaCanvas.clientHeight;
    if (cavaCanvas.width !== Math.round(w * dpr) || cavaCanvas.height !== Math.round(h * dpr)) {
        cavaCanvas.width = Math.round(w * dpr);
        cavaCanvas.height = Math.round(h * dpr);
    }
    cavaCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cavaCtx.clearRect(0, 0, w, h);

    if (cavaAnalyser) cavaAnalyser.getByteFrequencyData(cavaBins);
    const binHz = audioCtx ? audioCtx.sampleRate / cavaAnalyser.fftSize : 1;
    const ratio = CAVA_MAX_HZ / CAVA_MIN_HZ;

    for (let i = 0; i < CAVA_BARS_PER_SIDE; i++) {
        let target = 0;
        if (cavaAnalyser) {
            const loHz = CAVA_MIN_HZ * ratio ** (i / CAVA_BARS_PER_SIDE);
            const hiHz = CAVA_MIN_HZ * ratio ** ((i + 1) / CAVA_BARS_PER_SIDE);
            const lo = Math.floor(loHz / binHz);
            const hi = Math.min(cavaBins.length, Math.max(lo + 1, Math.ceil(hiHz / binHz)));
            let peak = 0;
            for (let b = lo; b < hi; b++) peak = Math.max(peak, cavaBins[b]);
            // Lift the floor and tilt toward the highs, which naturally carry
            // much less energy than the bass.
            const tilt = 1 + (i / CAVA_BARS_PER_SIDE) * 0.4;
            target = Math.min(1, Math.max(0, (peak / 255 - 0.12) / 0.88) * tilt);
        }
        const level = cavaLevels[i];
        cavaLevels[i] = target > level ? target : Math.max(target, level - CAVA_FALL_PER_SEC * dt);
    }

    const [top, bottom] = cavaColors[lyricTheme] || cavaColors.melancholic;
    const alpha = 0.5 + beat.kick * 0.35;
    const gradient = cavaCtx.createLinearGradient(0, h, 0, 0);
    gradient.addColorStop(0, `rgba(${bottom.join(', ')}, ${alpha * 0.25})`);
    gradient.addColorStop(1, `rgba(${top.join(', ')}, ${alpha})`);
    cavaCtx.fillStyle = gradient;

    const total = CAVA_BARS_PER_SIDE * 2;
    const gap = Math.max(2, w / total * 0.28);
    const barW = (w - gap * (total - 1)) / total;
    const radius = Math.min(barW / 2, 6);
    const mid = w / 2;
    cavaCtx.beginPath();
    for (let i = 0; i < CAVA_BARS_PER_SIDE; i++) {
        const barH = Math.max(2, cavaLevels[i] ** 1.3 * h * 0.92);
        const offset = gap / 2 + i * (barW + gap);
        cavaCtx.roundRect(mid + offset, h - barH, barW, barH, [radius, radius, 0, 0]);
        cavaCtx.roundRect(mid - offset - barW, h - barH, barW, barH, [radius, radius, 0, 0]);
    }
    cavaCtx.fill();
}

// Writing a custom property restyles everything that inherits it, so skip
// the write when the rounded value hasn't moved (e.g. between beats).
const beatVarCache = {};
function setBeatVar(name, value) {
    if (beatVarCache[name] === value) return;
    beatVarCache[name] = value;
    document.documentElement.style.setProperty(name, value);
}

function updateUptempo(now) {
    if (!uptempo) return;
    const dt = Math.min(0.1, (now - (beat.lastFrame || now)) / 1000);
    beat.lastFrame = now;
    beat.kick *= Math.exp(-dt / KICK_DECAY_SEC);
    beat.snare *= Math.exp(-dt / SNARE_DECAY_SEC);
    if (beatAnalyser) detectBeats(now);

    setBeatVar('--kick', beat.kick.toFixed(3));
    setBeatVar('--snare', beat.snare.toFixed(3));
    setBeatVar('--bass', beat.bass.toFixed(3));
    setBeatVar('--shake-dir', String(beat.shakeDir));
    drawCava(dt);
}

function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

function getArtFromCache(key) {
    return artCacheMemory.get(key) || null;
}

function saveArtToCache(key, entry) {
    artCacheMemory.set(key, entry);
    if (artCacheMemory.size > ART_CACHE_MAX_ENTRIES) {
        const oldestKey = [...artCacheMemory.entries()]
            .sort((a, b) => (a[1].savedAt || 0) - (b[1].savedAt || 0))[0]?.[0];
        if (oldestKey) artCacheMemory.delete(oldestKey);
    }
    persistArtCache();
}

async function resolveAndCacheCover(state) {
    if (sessionCustomBackground) {
        applyBackgroundImage(sessionCustomBackground);
        return;
    }

    const key = buildCacheKey(state);
    const coverUrl = extractCoverUrl(state);
    if (!coverUrl) return;

    const cached = getArtFromCache(key);

    if (key === currentBackgroundKey && cached?.url === coverUrl) {
        applyBackgroundImage(cached?.dataUrl || coverUrl);
        return;
    }

    currentBackgroundKey = key;
    applyBackgroundImage(cached?.dataUrl || coverUrl);

    if (cached?.url === coverUrl && cached?.dataUrl) {
        saveArtToCache(key, cached);
        return;
    }

    saveArtToCache(key, { url: coverUrl, savedAt: Date.now(), dataUrl: null });

    try {
        const response = await fetch(coverUrl, { mode: 'cors' });
        if (!response.ok) return;
        const blob = await response.blob();
        if (blob.size > ART_MAX_BLOB_BYTES) return;

        const dataUrl = await blobToDataUrl(blob);
        saveArtToCache(key, { url: coverUrl, dataUrl, savedAt: Date.now() });
        if (currentBackgroundKey === key && !sessionCustomBackground) {
            applyBackgroundImage(dataUrl);
        }
    } catch {
        // Pear / YouTube URL still shown if image fetch is blocked
    }
}

// --- GPU acceleration & VSync -------------------------------------------------
// Both switches live in the main process (Chromium's GPU flags are fixed at
// launch), reached through the preload bridge. Hidden when the page runs
// outside the Electron app. The status line also shows the measured frame
// rate, so the effect of either switch is visible.
const renderSettingEls = document.querySelectorAll('.render-setting');
const gpuToggle = document.getElementById('gpu-toggle');
const vsyncToggle = document.getElementById('vsync-toggle');
const gpuStatus = document.getElementById('gpu-status');
let renderStatusText = '';
let measuredFps = 0;
let fpsFrames = 0;
let fpsWindowStart = 0;

function describeRenderStatus({ gpuAcceleration, vsync, features }) {
    const onGpu = String(features?.gpu_compositing || '').startsWith('enabled');
    const mode = !gpuAcceleration ? 'Software rendering (GPU off)'
        : onGpu ? 'Rendering on the GPU' : 'GPU unavailable — rendering in software';
    return `${mode} · VSync ${vsync ? 'on' : 'off'}`;
}

function showRenderStatus() {
    gpuStatus.textContent = measuredFps ? `${renderStatusText} · ${measuredFps} fps` : renderStatusText;
}

// Called once per animation frame from renderLoop.
function countFrame(now) {
    if (!renderStatusText) return;
    fpsFrames++;
    if (!fpsWindowStart) fpsWindowStart = now;
    if (now - fpsWindowStart < 1000) return;
    const fps = Math.round(fpsFrames * 1000 / (now - fpsWindowStart));
    fpsFrames = 0;
    fpsWindowStart = now;
    if (fps !== measuredFps) {
        measuredFps = fps;
        showRenderStatus();
    }
}

function bindRenderToggle(toggle, key, label) {
    toggle.addEventListener('change', () => {
        const restartNow = window.confirm(`Restart PearLyrics now to apply the ${label} setting?`);
        window.pearLyrics.setRenderSetting(key, toggle.checked, restartNow);
        if (!restartNow) renderStatusText = 'Applies on next launch';
        showRenderStatus();
    });
}

async function initRenderSettings() {
    if (!window.pearLyrics?.getRenderStatus) return;
    const status = await window.pearLyrics.getRenderStatus();
    renderSettingEls.forEach((el) => el.classList.remove('hidden'));
    gpuToggle.checked = status.gpuAcceleration;
    vsyncToggle.checked = status.vsync;
    renderStatusText = describeRenderStatus(status);
    showRenderStatus();
    bindRenderToggle(gpuToggle, 'gpuAcceleration', 'GPU');
    bindRenderToggle(vsyncToggle, 'vsync', 'VSync');
}

initRenderSettings();

debugToggle.addEventListener('change', (e) => {
    debugTerminal.classList.toggle('hidden', !e.target.checked);
});

document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' && e.key !== ' ') return;
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) {
        return;
    }
    e.preventDefault();
    controlsPanel.classList.toggle('controls-panel--hidden');
});

portInput.addEventListener('input', applyConnectionSettings);

bgInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = (ev) => {
            sessionCustomBackground = ev.target.result;
            applyBackgroundImage(sessionCustomBackground);
        };
        reader.readAsDataURL(file);
    }
});

manualLrcInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;

    let lines = [];
    try {
        lines = parseLRCString(await file.text());
    } catch (err) {
        console.warn('Manual .lrc read failed:', err);
    }
    if (!lines.length) {
        window.alert('No timestamped lines ("[mm:ss.xx] text") found in this .lrc file.');
        return;
    }
    if (!lastTrackState?.title) {
        window.alert('No song is playing yet — wait for the player to report a track, then load the .lrc again.');
        return;
    }

    applyLyrics(lines, lastTrackState, MANUAL_LRC_SOURCE);
    setLyricsStatus('found');
});

function resetPlaybackState() {
    currentLineIndex = -1;
    isFetchingFallback = false;
    fallbackFailed = false;
    lastPlayerState = null;
    lastSyncWallTime = 0;
    clearWbwTimers();
    wbwLineIndex = -1;
}

function resetState() {
    currentTrackId = '';
    currentBackgroundKey = '';
    cachedLyrics = null;
    lastLyricsSource = '';
    resetPlaybackState();
}

function normalizePearState(song, extra = {}) {
    const s = song && typeof song === 'object' ? song : {};
    const paused =
        extra.isPlaying === false ||
        s.isPaused === true ||
        extra.paused === true;
    return {
        ...s,
        title: s.title || extra.title,
        artist: s.artist || extra.artist,
        videoId: s.videoId || extra.videoId,
        songDuration: s.songDuration ?? s.duration ?? extra.songDuration,
        elapsedSeconds:
            extra.position != null
                ? extra.position
                : (s.elapsedSeconds ?? extra.elapsedSeconds),
        isPaused: paused,
        imageSrc: s.imageSrc ?? s.image ?? extra.imageSrc,
        album: s.album ?? extra.album,
    };
}

function normalizeTrackTitle(title) {
    if (!title) return '';
    return title
        .replace(/\s*[\(\[][^\)\]]*(official|video|audio|lyric|visualizer|hd|4k|topic)[^\)\]]*[\)\]]\s*/gi, ' ')
        .replace(/\s*-\s*topic\s*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeArtistName(artist) {
    if (!artist) return '';
    return artist
        .replace(/\s*-\s*topic\s*$/i, '')
        .replace(/\s*(,|&|\band\b|\bet\b)\s*/gi, ', ')
        .trim();
}

function getTrackDurationSec(state) {
    const candidates = [
        state.songDuration,
        state.duration,
        state.lengthSeconds,
        state.length,
        state.totalDuration,
    ];
    for (const value of candidates) {
        if (value != null && !Number.isNaN(Number(value)) && Number(value) > 0) {
            const num = Number(value);
            return num > 10000 ? Math.round(num / 1000) : Math.round(num);
        }
    }
    return null;
}

function getPlaybackMs(state) {
    if (state.elapsedSeconds != null && !Number.isNaN(state.elapsedSeconds)) return state.elapsedSeconds * 1000;
    if (state.elapsedTime != null) return state.elapsedTime;
    if (state.progress != null) return state.progress;
    return 0;
}

function isPlayerPaused(state) {
    return state.isPaused === true || state.paused === true;
}

function syncPlaybackAnchor(state) {
    lastPlayerState = state;
    lastSyncWallTime = performance.now();
}

function getInterpolatedPlaybackMs() {
    if (!lastPlayerState) return 0;
    const base = getPlaybackMs(lastPlayerState);
    if (isPlayerPaused(lastPlayerState)) return base;
    return base + (performance.now() - lastSyncWallTime);
}

function updateDebugPanel(payload, errMessage) {
    if (!debugToggle.checked) return;
    const header = [
        `Pear API: pas de paroles dans /song (métadonnées + sync uniquement).`,
        `Source paroles: ${lastLyricsSource || '—'}`,
        `WebSocket: ${pearWsConnected ? 'connecté' : 'déconnecté'}`,
        '',
    ].join('\n');
    if (errMessage) {
        jsonViewer.innerText = `${header}Offline: ${errMessage}`;
        return;
    }
    jsonViewer.innerText = `${header}${JSON.stringify(payload, null, 2)}`;
}

function handlePearWsMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'POSITION_CHANGED' && typeof msg.position === 'number') {
        if (lastPlayerState) {
            lastPlayerState.elapsedSeconds = msg.position;
            lastSyncWallTime = performance.now();
        }
        return;
    }

    if (msg.type === 'PLAYER_STATE_CHANGED') {
        if (lastPlayerState && typeof msg.isPlaying === 'boolean') {
            lastPlayerState.isPaused = !msg.isPlaying;
            if (typeof msg.position === 'number') lastPlayerState.elapsedSeconds = msg.position;
            lastSyncWallTime = performance.now();
        }
        return;
    }

    if (msg.song) {
        const state = normalizePearState(msg.song, {
            position: msg.position,
            isPlaying: msg.isPlaying,
        });
        updateDebugPanel(state);
        processTrackState(state);
    }
}

function connectPearWebSocket() {
    if (pearWs) {
        pearWs.onclose = null;
        pearWs.close();
        pearWs = null;
    }
    pearWsConnected = false;

    const wsUrl = `ws://${currentHost}:${currentPort}/api/v1/ws`;
    try {
        const socket = new WebSocket(wsUrl);
        pearWs = socket;

        socket.onopen = () => {
            pearWsConnected = true;
            schedulePearPolling();
        };

        socket.onmessage = (event) => {
            try {
                handlePearWsMessage(JSON.parse(event.data));
            } catch (err) {
                console.warn('Pear WS parse error:', err);
            }
        };

        socket.onclose = () => {
            pearWsConnected = false;
            pearWs = null;
            schedulePearPolling();
            setTimeout(connectPearWebSocket, PEAR_WS_RECONNECT_MS);
        };

        socket.onerror = () => {
            socket.close();
        };
    } catch (err) {
        console.warn('Pear WS connect failed:', err);
        setTimeout(connectPearWebSocket, PEAR_WS_RECONNECT_MS);
    }
}

async function pollPearAPI() {
    const targetUrl = `${getApiBaseUrl()}/api/v1/song`;
    try {
        const response = await fetch(targetUrl, { mode: 'cors' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const state = normalizePearState(data);

        updateDebugPanel(state);
        processTrackState(state);
    } catch (err) {
        updateDebugPanel(null, err.message);
        setLyricsStatus('waiting');
        lyricsTarget.innerHTML = `<div class="lyric-line animation-pulse" style="opacity: 0.4; font-size: 1.6rem;">Awaiting ${currentHost}:${currentPort}...</div>`;
    }
}

function processTrackState(state) {
    lastTrackState = state;
    const trackIdentifier = state.videoId || `${state.title}|${state.artist}`;

    if (trackIdentifier !== currentTrackId) {
        resetPlaybackState();
        currentTrackId = trackIdentifier;
        currentBackgroundKey = '';
        lastLyricsSource = '';
        cachedLyrics = getLyricsFromCache(state);
    }

    resolveAndCacheCover(state);

    if ((!cachedLyrics || cachedLyrics.length === 0) && !isFetchingFallback && !fallbackFailed && state.title) {
        fetchOnlineSyncedFallback(state);
        setLyricsStatus('searching');
        if (noLyricsNote) {
            showNoLyricsNote();
        } else {
            lyricsTarget.innerHTML = `<div class="lyric-line animation-pulse" style="font-size: 2.2rem; opacity: 0.6;">Searching synced lyrics...</div>`;
        }
        return;
    }

    if (!cachedLyrics || cachedLyrics.length === 0) {
        if (isFetchingFallback) return;
        lastPlayerState = null;
        setLyricsStatus('none');
        if (noLyricsNote) {
            showNoLyricsNote();
        } else {
            lyricsTarget.innerHTML = `<div class="lyric-line" style="opacity: 0.4; font-size: 2.2rem;">No synced lines found for this track</div>`;
        }
        return;
    }

    setLyricsStatus('found');
    syncPlaybackAnchor(state);
}

// Retry after a network error instead of giving up on the track for good.
const LYRICS_RETRY_MS = 10000;
let lyricsFetchToken = 0;

async function lrclibFetch(path, params) {
    const url = new URL(`https://lrclib.net/api/${path}`);
    Object.entries(params).forEach(([key, value]) => { if (value) url.searchParams.set(key, value); });
    const res = await fetch(url, { headers: LRCLIB_HEADERS });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`LRCLIB HTTP ${res.status}`);
    return res.json();
}

// Synced result closest in length to the playing track. With `strict`, only
// within 5 s, so a same-titled song by someone else isn't picked.
function pickSyncedMatch(results, durationSec, strict) {
    const withSync = (results || []).filter((track) => track.syncedLyrics);
    if (!durationSec) return withSync[0] || null;
    const distance = (track) => (track.duration ? Math.abs(track.duration - durationSec) : Infinity);
    const best = withSync.sort((a, b) => distance(a) - distance(b))[0] || null;
    return !strict || (best && distance(best) <= 5) ? best : null;
}

async function findSyncedLyrics(state) {
    const title = normalizeTrackTitle(state.title);
    const artist = normalizeArtistName(state.artist);
    const firstArtist = artist.split(', ')[0];
    const album = state.album || state.albumName || '';
    const durationSec = getTrackDurationSec(state);

    if (durationSec) {
        const track = await lrclibFetch('get', {
            track_name: title, artist_name: artist, album_name: album, duration: String(durationSec),
        });
        if (track?.syncedLyrics) return track.syncedLyrics;
    }

    // YouTube's artist string often doesn't match LRCLIB's ("A y B" vs
    // "A, B", or the second artist missing), so widen the search step by step.
    const searches = [
        { track_name: title, artist_name: artist },
        firstArtist !== artist && { track_name: title, artist_name: firstArtist },
        { q: `${title} ${firstArtist}` },
    ].filter(Boolean);
    let artistResults = null;
    for (const params of searches) {
        const results = await lrclibFetch('search', params);
        artistResults ??= results;
        const match = pickSyncedMatch(results, durationSec, true);
        if (match) return match.syncedLyrics;
    }
    // Nothing the right length: any synced version by the exact artist.
    return pickSyncedMatch(artistResults, durationSec, false)?.syncedLyrics || null;
}

async function fetchOnlineSyncedFallback(state) {
    isFetchingFallback = true;
    if (lastLyricsSource === MANUAL_LRC_SOURCE) {
        isFetchingFallback = false;
        return;
    }
    const cached = getLyricsFromCache(state);
    if (cached?.length) {
        applyLyrics(cached, state, 'cache');
        isFetchingFallback = false;
        return;
    }

    // The track may change while LRCLIB answers; a stale answer must not
    // land on (or mark as lyric-less) whatever is playing by then.
    const token = ++lyricsFetchToken;
    const trackId = currentTrackId;
    const isCurrent = () => token === lyricsFetchToken && trackId === currentTrackId;
    try {
        const synced = await findSyncedLyrics(state);
        if (synced) {
            const lines = parseLRCString(synced);
            if (!isCurrent()) {
                saveLyricsToCache(state, lines, 'lrclib');
            } else if (lastLyricsSource !== MANUAL_LRC_SOURCE) {
                applyLyrics(lines, state, 'lrclib');
            }
        } else if (isCurrent()) {
            fallbackFailed = true;
        }
    } catch (err) {
        console.error('Fallback engine error:', err);
        if (isCurrent()) {
            fallbackFailed = true;
            setTimeout(() => {
                if (trackId === currentTrackId && !cachedLyrics?.length) fallbackFailed = false;
            }, LYRICS_RETRY_MS);
        }
    } finally {
        if (isCurrent()) isFetchingFallback = false;
    }
}

function parseLRCString(lrcText) {
    const lines = lrcText.split('\n');
    const processedLines = [];
    const timeRegex = /\[(\d+):(\d{2})(?:\.(\d{1,3}))?\]/g;

    lines.forEach((line) => {
        const timestamps = [];
        let match;
        while ((match = timeRegex.exec(line)) !== null) {
            const minutes = parseInt(match[1], 10);
            const seconds = parseInt(match[2], 10);
            const frac = match[3] ? match[3].padEnd(3, '0').substring(0, 3) : '000';
            const ms = parseInt(frac, 10);
            timestamps.push((minutes * 60 + seconds) * 1000 + ms);
        }
        const text = line.replace(/\[(\d+):(\d{2})(?:\.(\d{1,3}))?\]/g, '').trim();
        if (text && timestamps.length > 0) {
            timestamps.forEach((time) => processedLines.push({ time, text }));
        }
    });
    return processedLines.sort((a, b) => a.time - b.time);
}

const LAST_LINE_FALLBACK_MS = 4000;

// Time from a line's start until the next line — or, for the last line, until
// the song ends, so a long outro still gets the music-note icon.
function getLineAvailableMs(lines, index) {
    const start = lines[index].time ?? 0;
    if (index + 1 < lines.length) return (lines[index + 1].time ?? 0) - start;
    const durationSec = lastPlayerState ? getTrackDurationSec(lastPlayerState) : null;
    if (durationSec) return Math.max(LAST_LINE_FALLBACK_MS, durationSec * 1000 - start);
    return LAST_LINE_FALLBACK_MS;
}

let displayLyricsMemo = { source: null, commaBreak: false, maxLineMs: 0, lines: null };

// The lines actually rendered. With the comma option on, each lyric line is
// split after every word ending in "," and the part that follows gets its own
// timestamp — the moment the word before the comma finishes its slot.
function getDisplayLyrics() {
    const memo = displayLyricsMemo;
    if (memo.source === cachedLyrics && memo.commaBreak === commaBreak && memo.maxLineMs === maxLineMs) {
        return memo.lines;
    }
    let lines = cachedLyrics;
    if (commaBreak) {
        lines = [];
        cachedLyrics.forEach((line, i) => {
            const words = getLineText(line).split(/\s+/).filter(Boolean);
            const start = line.time ?? 0;
            const availableMs = getLineAvailableMs(cachedLyrics, i);
            const slotMs = getWordSlotMs(getLineBudgetMs(availableMs), words.length || 1);
            let segStart = 0;
            words.forEach((word, w) => {
                if (word.endsWith(',') || w === words.length - 1) {
                    lines.push({ time: start + segStart * slotMs, text: words.slice(segStart, w + 1).join(' ') });
                    segStart = w + 1;
                }
            });
        });
    }
    displayLyricsMemo = { source: cachedLyrics, commaBreak, maxLineMs, lines };
    return lines;
}

function getLineStartMs(lines, index) {
    return lines[index].time ?? 0;
}

function getLineText(line) {
    const raw = line.text || line.words || line.line || '';
    if (Array.isArray(raw)) return raw.join(' ');
    return String(raw).trim();
}

function renderTimestamps(progressMs) {
    const syncMs = getSyncMs(progressMs);
    const lines = getDisplayLyrics();

    let activeIndex = -1;
    for (let i = 0; i < lines.length; i++) {
        if (syncMs >= getLineStartMs(lines, i)) {
            activeIndex = i;
        } else {
            break;
        }
    }

    if (activeIndex === -1) {
        // Before the first timestamped line — an instrumental intro.
        // currentLineIndex uses -2 as "icon already shown" so this only
        // fires once, not every animation frame.
        if (currentLineIndex !== -2) {
            currentLineIndex = -2;
            clearWbwTimers();
            wbwLineIndex = -2;
            showInstrumentalIcon(-2);
        }
        return;
    }

    if (activeIndex === currentLineIndex) {
        return;
    }

    const text = getLineText(lines[activeIndex]);
    if (!text) return;

    const availableMs = getLineAvailableMs(lines, activeIndex);

    currentLineIndex = activeIndex;
    pulseBackground();
    startWordByWord(text, availableMs, activeIndex);
}

// Word-by-word state (declared at top of file)

function clearWbwTimers() {
    wbwTimers.forEach(clearTimeout);
    wbwTimers = [];
}

// Deterministic pseudo-random in [0, 1) so a given word/line keeps the same
// "chaotic" tilt/drift across re-renders instead of jittering every frame.
function seededRand(seed) {
    const x = Math.sin(seed * 12.9898) * 43758.5453;
    return x - Math.floor(x);
}

function applyWordChaos(span, lineIndex, wordIndex) {
    const tilt = (seededRand(lineIndex * 97 + wordIndex * 13 + 1) * 2 - 1) * 14;
    const drift = (seededRand(lineIndex * 131 + wordIndex * 17 + 50) * 2 - 1) * 26;
    const restTilt = (seededRand(lineIndex * 173 + wordIndex * 19 + 90) * 2 - 1) * 3;
    span.style.setProperty('--word-tilt', `${tilt.toFixed(2)}deg`);
    span.style.setProperty('--word-drift', `${drift.toFixed(2)}px`);
    span.style.setProperty('--word-rest-tilt', `${restTilt.toFixed(2)}deg`);
}

// A gap between lines longer than this is treated as an instrumental break —
// the music-note icon replaces the lingering last word for the remainder.
const INSTRUMENTAL_GAP_MS = 6000;
const MIN_LINE_MS = 500;

// Each word gets an equal time slot, spread evenly across the whole line.
// The cap only stops a line from crawling through a long instrumental gap —
// past it, the leftover time goes to the music-note icon instead.
const MAX_WORD_SLOT_MS = 1500;

// The time a line's words get spread over: the gap until the next line,
// shortened to the user's max line time when one is set.
function getLineBudgetMs(availableMs) {
    return maxLineMs > 0 ? Math.min(availableMs, maxLineMs) : availableMs;
}

function getWordSlotMs(availableMs, wordCount) {
    return Math.max(80, Math.min(MAX_WORD_SLOT_MS, availableMs / wordCount));
}

function startWordByWord(textString, availableMs, lineIndex) {
    clearWbwTimers();
    wbwLineIndex = lineIndex;
    // The block mode keeps the old block on screen so it can slide out.
    if (lyricMode !== 'instagram') lyricsTarget.innerHTML = '';

    const words = textString.split(/\s+/).filter(Boolean);
    if (!words.length) return;

    // End Early shortens the line's whole time, never below half a second
    // (or the line's own time, if that's shorter).
    const lineEndMs = endEarlyMs > 0
        ? Math.max(Math.min(availableMs, MIN_LINE_MS), availableMs - endEarlyMs)
        : availableMs;
    const slotMs = getWordSlotMs(getLineBudgetMs(lineEndMs), words.length);

    // The entrance animations are deliberately slow/heavy for a dramatic feel,
    // but they must still fully resolve (blur -> 0) before the word is swapped
    // out, or fast lyrics end up looking permanently blurry. Scale the actual
    // animation duration to whatever slot this word gets, capped at the full
    // "dramatic" length for slower lines.
    const burstMs = Math.max(120, Math.min(500, slotMs * 0.85));
    const lineMs = Math.max(160, Math.min(1300, slotMs * 0.95));

    if (lyricMode === 'instagram') {
        showKineticBlock(words, slotMs, lineIndex);
    } else words.forEach((word, index) => {
        const t = setTimeout(() => {
            if (wbwLineIndex !== lineIndex) return;
            if (lyricMode === 'build-up') {
                showBuildUp(words, index, burstMs, lineMs, lineIndex);
            } else {
                showSingleWord(word, burstMs, lineMs, lineIndex, index);
            }
        }, index * slotMs);
        wbwTimers.push(t);
    });

    // Once the line is done, the music-note icon takes over after the note
    // delay, instead of leaving the last word frozen on screen. "Done" is
    // when its max line time runs out, or — without one — when its words
    // finish well before the next line (a long instrumental break).
    // Hold Until Next Line keeps the text up instead.
    const wordsEndMs = words.length * slotMs;
    let iconDelay = Infinity;
    if (maxLineMs > 0 && lineEndMs > maxLineMs) {
        iconDelay = Math.max(wordsEndMs, maxLineMs) + noteDelayMs;
    } else if (lineEndMs - wordsEndMs > INSTRUMENTAL_GAP_MS) {
        iconDelay = wordsEndMs + noteDelayMs;
    }
    const showsIcon = !holdLine && iconDelay < lineEndMs;
    if (showsIcon) {
        const t = setTimeout(() => {
            if (wbwLineIndex !== lineIndex) return;
            showInstrumentalIcon(lineIndex);
        }, iconDelay);
        wbwTimers.push(t);
    }

    // End Early: fade the text out before the next line. The music note, if
    // it took over, stays — the break isn't over yet.
    if (!holdLine && !showsIcon && lineEndMs < availableMs) {
        const t = setTimeout(() => {
            if (wbwLineIndex !== lineIndex) return;
            lyricsTarget.firstElementChild?.classList.add('lyric-line--out');
        }, lineEndMs);
        wbwTimers.push(t);
    }
}

function showInstrumentalIcon(lineIndex) {
    lyricsTarget.innerHTML = '';

    const lineWrapper = document.createElement('div');
    lineWrapper.className = 'lyric-line lyric-line--live instrumental-icon';
    lineWrapper.style.animationDuration = '900ms';

    const span = document.createElement('span');
    span.className = 'lyric-word';
    span.textContent = '♪';
    span.style.animationDuration = '500ms, 1800ms';
    span.style.animationDelay = '0s, 0s';
    applyWordChaos(span, lineIndex, 0);

    lineWrapper.appendChild(span);
    lyricsTarget.appendChild(lineWrapper);
}

function showSingleWord(word, burstMs, lineMs, lineIndex, wordIndex) {
    lyricsTarget.innerHTML = '';

    const lineWrapper = document.createElement('div');
    lineWrapper.className = 'lyric-line lyric-line--live';
    lineWrapper.style.animationDuration = `${lineMs}ms`;

    const span = document.createElement('span');
    span.className = 'lyric-word';
    span.textContent = word;
    span.style.animationDuration = `${burstMs}ms, 1800ms`;
    span.style.animationDelay = '0s, 0s';
    applyWordChaos(span, lineIndex, wordIndex);

    lineWrapper.appendChild(span);
    lyricsTarget.appendChild(lineWrapper);
}

function showBuildUp(words, revealedUpTo, burstMs, lineMs, lineIndex) {
    lyricsTarget.innerHTML = '';

    const lineWrapper = document.createElement('div');
    lineWrapper.className = 'lyric-line lyric-line--live';
    lineWrapper.style.animationDuration = `${lineMs}ms`;

    // Only render words up to revealedUpTo — no hidden placeholders.
    // justify-content: center on .lyric-line keeps the growing text centered.
    for (let index = 0; index <= revealedUpTo; index++) {
        const span = document.createElement('span');
        span.textContent = words[index];
        applyWordChaos(span, lineIndex, index);

        if (index < revealedUpTo) {
            // Already-revealed words: visible but dimmed, no animation
            span.className = 'lyric-word lyric-word--revealed';
        } else {
            // The newest word: full burst animation
            span.className = 'lyric-word';
            span.style.animationDuration = `${burstMs}ms, 1800ms`;
            span.style.animationDelay = '0s, 0s';
        }

        lineWrapper.appendChild(span);
    }

    lyricsTarget.appendChild(lineWrapper);
}

// Instagram "kinetic block" lyrics: the line's words are packed into a
// square — each row scaled to fill the width, and on some lines one row runs
// sideways down the left or right edge. Words pop in as they're sung, and
// each new block shoves the previous one off screen from a different side.
const KB_LINE_HEIGHT = 0.92;
let kbMeasureEl = null;

// Width of `text` at a 1px font size, in the block's font.
function kbMeasure(text) {
    if (!kbMeasureEl) {
        kbMeasureEl = document.createElement('span');
        kbMeasureEl.className = 'kb-text kb-measure';
        document.body.appendChild(kbMeasureEl);
    }
    kbMeasureEl.textContent = text;
    return (kbMeasureEl.offsetWidth || 100) / 100;
}

// Greedy rows of roughly even length, so the block comes out squarish.
function kbGroupRows(words) {
    const total = words.join(' ').length;
    const target = Math.max(4, Math.round(Math.sqrt(total) * 1.35));
    const rows = [];
    let row = [];
    words.forEach((text, index) => {
        const len = row.map((w) => w.text).concat(text).join(' ').length;
        if (row.length && len > target) {
            rows.push(row);
            row = [];
        }
        row.push({ text, index });
    });
    if (row.length) rows.push(row);
    // Don't strand a tiny word ("a", "me") on a giant last row.
    if (rows.length > 1 && rows[rows.length - 1].map((w) => w.text).join(' ').length <= 3) {
        rows[rows.length - 2].push(...rows.pop());
    }
    return rows;
}

const kbRowText = (row) => row.map((w) => w.text).join(' ');

function kbLayout(rows, lineIndex, size) {
    const gap = size * 0.03;
    const maxFont = size * 0.42;
    let side = null;
    let col = null;
    const roll = seededRand(lineIndex * 41 + 7);
    if (rows.length >= 2 && roll < sidewaysChance) {
        // Left column reads bottom-to-top, so it takes the first row;
        // right column reads top-to-bottom and takes the last.
        side = roll < sidewaysChance / 2 ? 'left' : 'right';
        col = side === 'left' ? rows[0] : rows[rows.length - 1];
        rows = side === 'left' ? rows.slice(1) : rows.slice(0, -1);
    }
    const widths = rows.map((r) => kbMeasure(kbRowText(r)));
    const colLen = col ? kbMeasure(kbRowText(col)) : 0;
    // The column's thickness depends on the stack's height, which depends
    // on how much width the column leaves — a few rounds settle it.
    let colW = col ? size * 0.2 : 0;
    let fonts = [];
    let stackH = 0;
    let colFont = 0;
    for (let i = 0; i < 4; i++) {
        const innerW = size - (col ? colW + gap : 0);
        fonts = widths.map((w) => Math.min(maxFont, innerW / w));
        stackH = fonts.reduce((h, f) => h + f * KB_LINE_HEIGHT, 0);
        if (!col) break;
        colFont = Math.min(maxFont, stackH / colLen);
        colW = colFont * KB_LINE_HEIGHT;
    }
    return { rows, fonts, stackH, col, colFont, side, gap };
}

function kbRowEl(row, font, spans, className) {
    const el = document.createElement('div');
    el.className = `kb-text ${className}`;
    el.style.fontSize = `${font.toFixed(2)}px`;
    row.forEach((w, i) => {
        if (i) el.appendChild(document.createTextNode(' '));
        const span = document.createElement('span');
        span.className = 'kb-word';
        span.textContent = w.text;
        spans[w.index] = span;
        el.appendChild(span);
    });
    return el;
}

const KB_DIRECTIONS = [[0, 1], [0, -1], [1, 0], [-1, 0]];

function showKineticBlock(words, slotMs, lineIndex) {
    const size = Math.min(lyricsTarget.clientWidth || 600, window.innerHeight * 0.62, 620);

    let stage = lyricsTarget.firstElementChild;
    if (!stage || !stage.classList.contains('kb-stage')) {
        lyricsTarget.innerHTML = '';
        stage = document.createElement('div');
        stage.className = 'kb-stage';
        lyricsTarget.appendChild(stage);
    }
    stage.classList.remove('lyric-line--out');
    stage.style.height = `${size}px`;

    // Where this block comes from; the old one gets pushed the same way.
    const [dx, dy] = KB_DIRECTIONS[Math.floor(seededRand(lineIndex * 53 + 11) * 4)];
    const spin = seededRand(lineIndex * 61 + 5);
    const rot = spin < 0.3 ? (spin < 0.15 ? -90 : 90) : (spin * 2 - 1) * 6;
    const dist = size * 0.7;

    [...stage.children].forEach((old) => {
        if (old.classList.contains('kb-block--out')) return;
        old.style.setProperty('--kb-out-x', `${-dx * dist}px`);
        old.style.setProperty('--kb-out-y', `${-dy * dist}px`);
        old.style.setProperty('--kb-out-rot', `${-rot * 0.5}deg`);
        old.classList.add('kb-block--out');
        setTimeout(() => old.remove(), 550);
    });

    const layout = kbLayout(kbGroupRows(words), lineIndex, size);
    const spans = [];

    const block = document.createElement('div');
    block.className = 'kb-block';
    block.style.setProperty('--kb-x', `${dx * dist}px`);
    block.style.setProperty('--kb-y', `${dy * dist}px`);
    block.style.setProperty('--kb-rot', `${rot}deg`);

    const inner = document.createElement('div');
    inner.className = 'kb-inner';
    inner.style.gap = `${layout.gap}px`;
    if (layout.stackH > size) inner.style.transform = `scale(${size / layout.stackH})`;

    const stack = document.createElement('div');
    stack.className = 'kb-stack';
    layout.rows.forEach((row, i) => stack.appendChild(kbRowEl(row, layout.fonts[i], spans, 'kb-row')));

    if (layout.col) {
        const col = kbRowEl(layout.col, layout.colFont, spans, `kb-col kb-col--${layout.side}`);
        col.style.height = `${layout.stackH}px`;
        if (layout.side === 'left') inner.append(col, stack);
        else inner.append(stack, col);
    } else {
        inner.appendChild(stack);
    }

    block.appendChild(inner);
    stage.appendChild(block);

    spans.forEach((span, index) => {
        const t = setTimeout(() => {
            if (wbwLineIndex !== lineIndex) return;
            span.classList.add('kb-word--on');
        }, index * slotMs);
        wbwTimers.push(t);
    });
}

function renderLoop() {
    if (cachedLyrics?.length && lastPlayerState) {
        renderTimestamps(getInterpolatedPlaybackMs());
    }
    const now = performance.now();
    updateUptempo(now);
    countFrame(now);
    requestAnimationFrame(renderLoop);
}

function schedulePearPolling() {
    if (pearPollTimer) clearInterval(pearPollTimer);
    const ms = pearWsConnected ? API_POLL_WS_MS : API_POLL_MS;
    pearPollTimer = setInterval(pollPearAPI, ms);
    pollPearAPI();
}

applyUptempo();
renderLoop();
connectPearWebSocket();
schedulePearPolling();