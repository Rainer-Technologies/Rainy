/**
 * Rainy Music Player - Audio Player Controller
 * Handles audio playback, progress, volume, queue, and reactions
 */
import { Logger } from './helper/logger.js';
import { LightShowEngine } from './lightshow/engine.js';
import { getAudioGraph, peekAudioGraph } from './audioGraph.js';
import { usePlaylistService } from './services/playlist.js';
import { useRatingService } from './services/rating.js';
import { usePlaybackService } from './services/playback.js';
import { ListenTracker, PlayRecorder } from './services/listenTracker.js';
import {
    CONNECT_MAX_QUEUE, ConnectService, connectLivePosition, connectWindowStart,
    normalizeRepeat, useConnectService
} from './services/connect.js';
import { useMusicService } from './services/music.js';
import { useContext } from './helper/context.js';
import { Utils } from './modules/utils.js';
import { pickBpmAwareShuffleIndex } from './modules/bpmShuffle.js';
import { MediaSessionController } from './modules/mediaSession.js';
import { SleepTimer } from './modules/sleepTimer.js';
import { SongRadio } from './modules/radio.js';
import { t } from './i18n/index.js';
import { THEMES } from './theme/index.js';

export class AudioPlayer {
    constructor() {
        this.audio = document.getElementById('audio-player');
        this.playlist = [];
        this.currentIndex = -1;
        this.isPlaying = false;
        this.isShuffle = false;
        this.repeatMode = 'none'; // 'none', 'all', 'one'
        this.tempoBySongId = new Map();
        this._tempoMapLoaded = false;
        this._tempoMapPromise = null;
        // Shuffle cycle ("shuffle bag"): keys of songs not yet played this
        // cycle. Null = no cycle in progress. Auto-advance draws WITHOUT
        // repeats until every song has played once; a manual song pick (or a
        // new playlist) resets the cycle.
        this._shuffleRemaining = null;
        this._autoAdvance = false;
        this.isBuffering = false;
        this.lastDisplayedTime = 0;
        this.isDraggingProgress = false;
        this.activeProgressBar = null;

        // Playback context tracking
        this.playbackContext = { type: 'library', id: null };
        this.lastSaveTime = 0;
        this.saveThrottleMs = 5000; // Save every 5 seconds
        this._lastServerSync = 0;
        this._lastServerSyncSig = null;
        this._lastServerSyncPos = null;
        this.lightShow = null;
        this.lightShowActive = false;
        this.queueModified = false; // Track if queue has been manually modified
        this.queueOperations = []; // Track add/remove operations for efficient storage
        this._fsQueueDirty = false;
        this._fsQueueDelegated = false;
        this._fsCloseTimer = null;
        this._dragOverItem = null;

        // Likes / Dislikes
        this.likedPlaylistId = null;
        this.likedSongIds = new Set();
        this.likedInitDone = false;
        this.dislikedSongIds = new Set();

        // Lyrics
        this.lyricsActive = false;
        this.lyricsData = null;
        this.lyricsSongId = null;
        this.activeLyricIndex = -1;
        this.lyricsEffect = 'word';
        this._activeWordEls = null;
        this._activeWordLit = -1;
        this._slideWordFracs = null;
        this._slideFracsDirty = true;
        this._slideP = null;
        this._slideSnap = true;
        this._lyricsWordTimes = null;
        this._lyricsWordEnds = null;
        this._lyricsAnalysis = null;
        this._lyricsAnalysisSongId = null;
        this._lyricsAnalysisPromise = null;
        this._envelopeAbort = null;

        // A-B Repeat (section loop)
        this.abPointA = null; // seconds
        this.abPointB = null; // seconds

        // Equalizer (Web Audio API)
        this._eqContext = null;
        this._eqSource = null;
        this._eqFilters = [];
        this._eqEnabled = false;
        this._eqGains = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; // 10 bands

        // Crossfade
        this.crossfadeAudio = null; // secondary <audio> element
        this._crossfadeEnabled = false;
        this._crossfadeDuration = 5; // seconds
        this._crossfading = false;
        this._crossfadeTimer = null;
        this._crossfadeSession = null;
        this._crossfadeTriggered = false; // one attempt per song

        // Rainy Connect (cross-device control)
        this._connectDeviceId = null; // persistent id, generated in _initConnect()
        this._connectDeviceName = 'Web Player';
        this._connectHeartbeatTimer = null;
        this._connectPollTimer = null;

        // Controller mode: this player acts as a remote for another device
        this._controllerTarget = null; // { device_id, device_name } when controlling
        this._controllerPollTimer = null;
        this._controllerState = null; // last known remote state snapshot
        this._controllerBanner = null; // DOM element
        this._controllerLocal = null; // local queue state parked while controlling

        this.init();
    }

    init() {
        this.bindElements();
        this.bindEvents();
        this.loadSettings();
        this.restorePlaybackSpeed();
        this.restoreEq();
        this.restoreCrossfade();

        // Keep fullscreen mode in sync if the user switches themes or toggles safe mode while it is open.
        document.addEventListener('rainy:theme', () => this._syncFullscreenMode());

        // Media Session API (lock screen / media keys)
        this.mediaSession = new MediaSessionController(this);
        // Sleep timer with fade-out
        this.sleepTimer = new SleepTimer(this);
        this.radio = new SongRadio(this, {
            onEmpty: () => window.showToast?.(t('No similar songs found for this radio'), 'info'),
            onKeepFailed: () => {
                window.showToast?.(t('This song could not be downloaded'), 'error');
                this.updateKeepButtons();
            },
        });
        // Real listening-time tracker + persistent, retrying outbox for the
        // play history (see services/listenTracker.js)
        this._playRecorder = new PlayRecorder({
            onRecorded: () => window.dispatchEvent(new CustomEvent('rainy:plays-recorded')),
        });
        this._listenTracker = new ListenTracker({
            onEvent: (payload) => this._playRecorder.enqueue(payload),
        });
        this._playRecorder.flush();

        // Rainy Connect — register this player as a controllable device
        this._initConnect();
    }

    bindElements() {
        // Buttons
        this.playPauseBtn = document.getElementById('play-pause-btn');
        this.prevBtn = document.getElementById('prev-btn');
        this.nextBtn = document.getElementById('next-btn');
        this.shuffleBtn = document.getElementById('shuffle-btn');
        this.repeatBtn = document.getElementById('repeat-btn');

        // A-B Repeat
        this.abRepeatBtn = document.getElementById('ab-repeat-btn');
        this.abLoopRegion = document.getElementById('ab-loop-region');

        // Playback Speed
        this.speedBtn = document.getElementById('speed-btn');
        this.speedLabel = document.getElementById('speed-label');

        // Equalizer
        this.eqBtn = document.getElementById('eq-btn');

        // Crossfade
        this.crossfadeBtn = document.getElementById('crossfade-btn');
        this.crossfadeAudio = document.getElementById('crossfade-audio');

        // Progress
        this.progressBar = document.getElementById('progress-bar');
        this.progressFill = document.getElementById('progress-fill');
        this.currentTimeEl = document.getElementById('current-time');
        this.totalTimeEl = document.getElementById('total-time');

        // Volume
        this.volumeSlider = document.getElementById('volume-slider');
        this.volumeReadout = document.getElementById('volume-readout');

        // Now playing
        this.nowPlayingTitle = document.getElementById('now-playing-title');
        this.nowPlayingArtist = document.getElementById('now-playing-artist');
        this.nowPlayingArtwork = document.getElementById('now-playing-artwork');
        this.nowPlayingContainer = document.querySelector('.now-playing');
        this.likeBtn = document.getElementById('like-btn');
        this.dislikeBtn = document.getElementById('dislike-btn');
        this.keepBtn = document.getElementById('keep-btn');

        // Fullscreen Player
        this.fsContainer = document.getElementById('fullscreen-player');
        this.fsBackdrop = document.getElementById('fs-backdrop');
        this.fsCloseBtn = document.getElementById('fs-close-btn');
        this.fsQueueList = document.getElementById('fs-queue-list');
        this.fsArtwork = document.getElementById('fs-artwork');
        this.fsTitle = document.getElementById('fs-title');
        this.fsArtist = document.getElementById('fs-artist');

        // Fullscreen Controls
        this.fsPlayPauseBtn = document.getElementById('fs-play-pause-btn');
        this.fsPrevBtn = document.getElementById('fs-prev-btn');
        this.fsNextBtn = document.getElementById('fs-next-btn');
        this.fsShuffleBtn = document.getElementById('fs-shuffle-btn');
        this.fsRepeatBtn = document.getElementById('fs-repeat-btn');
        this.fsProgressBar = document.getElementById('fs-progress-bar');
        this.fsProgressFill = document.getElementById('fs-progress-fill');
        this.fsCurrentTimeEl = document.getElementById('fs-current-time');
        this.fsTotalTimeEl = document.getElementById('fs-total-time');

        if (this.fsPlayPauseBtn) {
            this.fsIconPlay = this.fsPlayPauseBtn.querySelector('.icon-play');
            this.fsIconPause = this.fsPlayPauseBtn.querySelector('.icon-pause');
        }

        this.fsVolumeBtn = document.getElementById('fs-volume-btn');
        this.fsVolumePopover = document.getElementById('fs-volume-popover');
        this.fsVolumeSlider = document.getElementById('fs-volume-slider');
        this.fsLikeBtn = document.getElementById('fs-like-btn');
        this.fsDislikeBtn = document.getElementById('fs-dislike-btn');
        this.fsKeepBtn = document.getElementById('fs-keep-btn');
        this.fsLightShowBtn = document.getElementById('fs-lightshow-btn');
        this.fsLightShowCanvas = document.getElementById('fs-lightshow-canvas');
        this.fsLyricsContainer = document.getElementById('fs-lyrics-container');
        this.fsLyricsScroll = document.getElementById('fs-lyrics-scroll');
        this.fsLyricsContent = document.getElementById('fs-lyrics-content');
        this.fsTabQueue = document.getElementById('fs-tab-queue');
        this.fsTabLyrics = document.getElementById('fs-tab-lyrics');

        // Icons
        this.iconPlay = this.playPauseBtn.querySelector('.icon-play');
        this.iconPause = this.playPauseBtn.querySelector('.icon-pause');
        this.iconLoading = this.playPauseBtn.querySelector('.icon-loading');
    }

    /** Bind each physical element once; only the active role drives the UI. */
    _bindAudioEvents(audio) {
        if (!audio) return;
        this._boundAudioElements ||= new WeakSet();
        if (this._boundAudioElements.has(audio)) return;
        this._boundAudioElements.add(audio);
        const handlers = {
            timeupdate: () => this.handleTimeUpdate(),
            loadedmetadata: () => this.handleMetadataLoaded(),
            ended: () => this.handleEnded(),
            play: () => this.handlePlay(),
            pause: () => {
                if (!(this._crossfading && audio.ended)) this.handlePause();
            },
            error: e => this.handleError(e),
            waiting: () => this.handleWaiting(),
            stalled: () => this.handleWaiting(),
            seeking: () => {
                if (this._crossfading) this._cancelCrossfade();
                this.handleWaiting();
            },
            canplay: () => this.handleCanPlay(),
            playing: () => this.handleCanPlay(),
            volumechange: () => {
                if (this._crossfading) this.crossfadeAudio.muted = audio.muted;
            },
            ratechange: () => {
                if (this._crossfading) this.crossfadeAudio.playbackRate = audio.playbackRate;
            },
            seeked: () => {
                this._listenTracker.sync(audio.currentTime || 0);
                this.handleCanPlay();
            },
        };
        for (const [event, handler] of Object.entries(handlers)) {
            audio.addEventListener(event, e => {
                if (audio === this.audio) handler(e);
                else if (audio === this.crossfadeAudio && this._crossfadeSession
                    && (['error', 'ended'].includes(event)
                        || (this._crossfadeSession.started && ['waiting', 'stalled'].includes(event)))) {
                    // Don't fade the working stream to silence if the next
                    // decoder runs out of data or fails.
                    this._cancelCrossfade();
                }
            });
        }
    }

    bindEvents() {
        this._bindAudioEvents(this.audio);
        this._bindAudioEvents(this.crossfadeAudio);

        window.addEventListener('resize', () => {
            this._slideFracsDirty = true;
        });

        // Page closing: finalise the listen and beacon the outbox out. Entries
        // stay queued (the server dedupes by play_id), so if the beacon is
        // dropped the next page load re-sends them.
        window.addEventListener('pagehide', () => {
            this._listenTracker.end();
            this._playRecorder.flushBeacon();
        });
        window.addEventListener('online', () => this._playRecorder.flush());

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                // Mobile browsers can kill a hidden tab without pagehide:
                // checkpoint the running listen (it keeps going) and push it out.
                this._listenTracker.checkpoint();
                this._playRecorder.flushBeacon();
            } else {
                this._playRecorder.flush();
                // Browsers suspend AudioContexts when the tab is hidden.
                // Resume so audio isn't silent when the user returns. The
                // graph is shared by the EQ and the light show's live mode.
                if (!this.audio.paused) peekAudioGraph(this.audio)?.resume();
            }
        });

        // Control buttons
        this.playPauseBtn.addEventListener('click', () => this.togglePlayPause());
        this.prevBtn.addEventListener('click', () => this.playPrevious());
        this.nextBtn.addEventListener('click', () => this.playNext());
        this.shuffleBtn.addEventListener('click', () => this.toggleShuffle());
        this.repeatBtn.addEventListener('click', () => this.toggleRepeat());
        if (this.abRepeatBtn) this.abRepeatBtn.addEventListener('click', () => this.handleAbRepeatClick());
        if (this.speedBtn) this.speedBtn.addEventListener('click', (e) => { e.stopPropagation(); this.showSpeedMenu(this.speedBtn); });
        if (this.eqBtn) this.eqBtn.addEventListener('click', (e) => { e.stopPropagation(); this.showEqMenu(this.eqBtn); });
        if (this.crossfadeBtn) this.crossfadeBtn.addEventListener('click', (e) => { e.stopPropagation(); this.showCrossfadeMenu(this.crossfadeBtn); });
        if (this.likeBtn) this.likeBtn.addEventListener('click', () => this.toggleLike());
        if (this.dislikeBtn) this.dislikeBtn.addEventListener('click', () => this.toggleDislike());
        if (this.keepBtn) this.keepBtn.addEventListener('click', () => this.keepCurrentSong());

        // Sleep timer button
        const sleepBtn = document.getElementById('sleep-timer-btn');
        if (sleepBtn) sleepBtn.addEventListener('click', () => this.showSleepTimerMenu(sleepBtn));

        // Queue button — toggle fullscreen player queue tab
        const queueBtn = document.getElementById('queue-btn');
        if (queueBtn) queueBtn.addEventListener('click', () => {
            this.toggleFullscreen();
            // Switch to queue tab if available
            const queueTab = document.querySelector('.fs-tab[data-tab="queue"]');
            if (queueTab) queueTab.click();
        });

        // Fullscreen events
        if (this.nowPlayingContainer) {
            this.nowPlayingContainer.addEventListener('click', (e) => {
                // Prevent opening if clicking buttons or artist links inside the container
                if (e.target.closest('button')) return;
                if (e.target.closest('.now-playing-artist')) return;
                this.toggleFullscreen();
            });
            this.nowPlayingContainer.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                if (e.target.closest('button')) return;
                e.preventDefault();
                this.toggleFullscreen();
            });
        }
        if (this.fsCloseBtn) {
            this.fsCloseBtn.addEventListener('click', () => this.toggleFullscreen());
        }
        if (this.fsArtwork) {
            this.fsArtwork.addEventListener('click', () => this.toggleFullscreen());
        }
        // Right-click on the cover opens the song's "three dots" menu
        for (const artwork of [this.nowPlayingArtwork, this.fsArtwork]) {
            artwork?.addEventListener('contextmenu', (e) => this.showCurrentSongMenu(e));
        }

        // Fullscreen Controls Events
        if (this.fsPlayPauseBtn) this.fsPlayPauseBtn.addEventListener('click', () => this.togglePlayPause());
        if (this.fsPrevBtn) this.fsPrevBtn.addEventListener('click', () => this.playPrevious());
        if (this.fsNextBtn) this.fsNextBtn.addEventListener('click', () => this.playNext());
        if (this.fsShuffleBtn) this.fsShuffleBtn.addEventListener('click', () => this.toggleShuffle());
        if (this.fsRepeatBtn) this.fsRepeatBtn.addEventListener('click', () => this.toggleRepeat());
        for (const bar of [this.progressBar, this.fsProgressBar]) {
            if (!bar) continue;
            bar.addEventListener('mousedown', (e) => this._startProgressDrag(e, bar));
            bar.addEventListener('touchstart', (e) => this._startProgressDrag(e, bar));
        }
        window.addEventListener('mousemove', (e) => this._moveProgressDrag(e));
        window.addEventListener('touchmove', (e) => this._moveProgressDrag(e));
        window.addEventListener('mouseup', () => this._endProgressDrag());
        window.addEventListener('touchend', () => this._endProgressDrag());

        if (this.fsVolumeBtn) this.fsVolumeBtn.addEventListener('click', () => this.toggleFsVolumePopover());
        if (this.fsVolumeSlider) this.fsVolumeSlider.addEventListener('input', (e) => this.handleFsVolumeChange(e));
        if (this.fsVolumeSlider) this._bindVolumeWheel(this.fsVolumeSlider);
        if (this.fsLikeBtn) this.fsLikeBtn.addEventListener('click', () => this.toggleLike());
        if (this.fsDislikeBtn) this.fsDislikeBtn.addEventListener('click', () => this.toggleDislike());
        if (this.fsKeepBtn) this.fsKeepBtn.addEventListener('click', () => this.keepCurrentSong());
        if (this.fsLightShowBtn) this.fsLightShowBtn.addEventListener('click', () => this.toggleLightShow());
        if (this.fsTabQueue) this.fsTabQueue.addEventListener('click', () => {
            if (this.lyricsActive) this.toggleLyrics();
        });
        if (this.fsTabLyrics) this.fsTabLyrics.addEventListener('click', () => {
            if (!this.lyricsActive) this.toggleLyrics();
        });

        // Volume
        this.volumeSlider.addEventListener('input', (e) => this.handleVolumeChange(e));
        this._bindVolumeWheel(this.volumeSlider);

        // Keyboard shortcuts live in modules/keyboardShortcuts.js
        document.addEventListener('click', (e) => {
            const target = e.target;
            if (!this.fsContainer || this.fsContainer.classList.contains('hidden')) return;
            if (!this.fsVolumePopover || this.fsVolumePopover.classList.contains('hidden')) return;
            if (target.closest('#fs-volume-popover') || target.closest('#fs-volume-btn')) return;
            this.fsVolumePopover.classList.add('hidden');
        });
    }

    loadSettings() {
        // Load volume from localStorage
        const savedVolume = localStorage.getItem('rainy_volume');
        if (savedVolume !== null) {
            this.audio.volume = parseFloat(savedVolume);
            this.volumeSlider.value = Math.round(parseFloat(savedVolume) * 1000) / 10;
        } else {
            this.audio.volume = 0.8;
        }
        // Set initial volume gradient
        this.updateVolumeGradient();
        if (this.fsVolumeSlider) {
            this.fsVolumeSlider.value = this.volumeSlider.value;
            this.updateFsVolumeGradient();
        }

        // Dislikes are now loaded from database via rating service
        // No localStorage loading needed
    }

    updateVolumeGradient() {
        const percent = this.volumeSlider.value;
        this.volumeSlider.style.setProperty('--volume-percent', `${percent}%`);
        if (this.volumeReadout) this.volumeReadout.textContent = this._formatVolumePercent(percent);
    }

    /**
     * Format a 0-100 volume value for the live readout. Whole numbers render
     * as "80%"; fractional (fine-tuned) values keep one decimal, e.g. "80.5%".
     */
    _formatVolumePercent(percent) {
        const n = Number(percent);
        if (!Number.isFinite(n)) return '—';
        return Number.isInteger(n) ? `${n}%` : `${n.toFixed(1)}%`;
    }

    /**
     * Re-sync the volume slider(s), gradient fill, and readout from the current
     * audio state (used after mute toggles / external volume changes). Does NOT
     * touch audio.volume or localStorage.
     */
    syncVolumeUI() {
        if (!this.audio || !this.volumeSlider) return;
        const pct = this.audio.muted ? 0 : Math.round(this.getVolume() * 1000) / 10;
        this.volumeSlider.value = pct;
        this.updateVolumeGradient();
        if (this.fsVolumeSlider) {
            this.fsVolumeSlider.value = pct;
            this.updateFsVolumeGradient();
        }
    }

    /**
     * Add scroll-wheel fine-tuning to a volume slider: ±1% per notch, or ±0.1%
     * while holding Shift. Routes through setVolume so everything stays in sync.
     */
    _bindVolumeWheel(slider) {
        if (!slider) return;
        slider.addEventListener('wheel', (e) => {
            e.preventDefault();
            const dir = e.deltaY < 0 ? 1 : -1; // scroll up = louder
            const step = e.shiftKey ? 0.1 : 1;
            const next = Math.max(0, Math.min(100, parseFloat(slider.value) + dir * step));
            // Mirror handleVolumeChange: in controller mode send to the remote
            // device instead of changing local volume.
            if (this.isControllerMode) { this._controllerCommand('volume', { volume: next }); return; }
            this.setVolume(next / 100);
        }, { passive: false });
    }
    updateFsVolumeGradient() {
        if (!this.fsVolumeSlider) return;
        const percent = this.fsVolumeSlider.value;
        this.fsVolumeSlider.style.setProperty('--volume-percent', `${percent}%`);
    }

    playSong(index, playlist = null, context = null) {
        // Distinguish auto-advance (playNext/playPrevious) from a user
        // picking a song: only a manual pick resets the shuffle cycle.
        const auto = this._autoAdvance;
        this._autoAdvance = false;
        // Controller mode: route playback to the remote device
        // BUT: if this is a Connect command (context.type === 'connect'), 
        // we're the target — play locally, don't forward.
        if (this.isControllerMode && context?.type !== 'connect') {
            if (!playlist) {
                // A row of the queue on screen, which is the remote's own:
                // jump there instead of sending its queue back as a new one.
                const song = this.playlist[index];
                if (song?.id != null) {
                    this._controllerCommand('play_song', {
                        song_id: song.id,
                        index: (this._controllerState?.queue_offset || 0) + index,
                    });
                }
                return;
            }
            // A window around the chosen track — a whole library is megabytes
            // of JSON for one click.
            const wanted = playlist[index];
            const start = connectWindowStart(playlist.length, index);
            const songs = playlist.slice(start, start + CONNECT_MAX_QUEUE).filter(s => s?.id != null);
            if (songs.length > 0) {
                this._controllerCommand('play_queue', {
                    queue: songs.map(s => this._connectSongSummary(s)),
                    index: Math.max(0, songs.indexOf(wanted)),
                });
            }
            return;
        }

        // Cancel any in-progress crossfade
        if (this._crossfading) this._cancelCrossfade();
        this._crossfadeTriggered = false;

        if (playlist) {
            this.playlist = playlist;
            // Reset queue modifications when switching to a new playlist/context
            this.queueModified = false;
            this.queueOperations = [];
            // A different queue: stage lyrics must be picked again manually.
            const prev = this.playbackContext;
            const sameContext = context && prev && prev.type === context.type
                && prev.id != null && String(prev.id) === String(context.id);
            if (!sameContext && this.lightShow) this.lightShow.resetStageLyrics();
        }

        if (this.playlist.length > 1) {
            this._ensureTempoMap();
        }

        // Update playback context if provided
        if (context) {
            this.playbackContext = context;
        }

        if (index < 0 || index >= this.playlist.length) {
            return;
        }

        this.currentIndex = index;
        const song = this.playlist[index];
        this._maybeExtendMix();  // no-op unless an endless mix is playing

        // Shuffle cycle bookkeeping: never repeat a song until the whole
        // playlist has played once. A manual selection (or a new playlist)
        // starts a fresh cycle; auto-advance keeps the current one going.
        if (this.isShuffle) {
            if (!this._shuffleRemaining || playlist || !auto) {
                this._resetShuffleCycle();
            }
            this._markShufflePlayed(index);
        }

        // Clear any A-B section loop from the previous song
        this.clearAbRepeat();

        const streamUrl = this._streamUrl(song);
        this.audio.src = streamUrl;

        // Picking a song is always a fresh listen, even the one already playing
        this._listenTracker.end();

        // Update now playing info
        this.updateNowPlaying(song);

        // Refresh lyrics for the new song if the panel is open (library only)
        if (this.lyricsActive && !song.videoId) {
            this.loadLyrics(song.id);
        }

        // Save playback state immediately on song change
        this.savePlaybackState();

        // Play
        this.audio.play().catch(err => {
            Logger.error('Playback error:', err);
        });
    }

    /**
     * Where a queue entry's audio comes from: library songs stream by
     * database id; entries without one (previews, radio tracks still
     * downloading) go through the YouTube preview proxy.
     */
    _streamUrl(song) {
        return song.id == null && song.videoId
            ? `/api/music/discover/preview/${encodeURIComponent(song.videoId)}`
            : `/api/music/stream/${song.id}`;
    }

    /** Stable cover URL keyed only by explicit cover version/override (no per-call Date.now). */
    _coverUrl(song) {
        if (!song) return null;
        const path = (song.id != null && window.app?.coverOverride?.[song.id]) || song.cover_path;
        if (!path) return null;
        const ver = song.id != null && (window.app?.coverVersion?.[song.id] || window.app?.coverVersions?.[song.id]);
        return `/api/music/cover/${encodeURIComponent(path)}${ver ? `?t=${ver}` : ''}`;
    }

    /** Trim old played history from the front of this.playlist during endless mixes/radio. */
    _trimPlayedHistory(maxPlayed = 50) {
        let drop = this.currentIndex - maxPlayed;
        if (this._crossfadeSession) {
            drop = Math.min(drop, this._crossfadeSession.nextIndex);
        }
        if (drop <= 0) return 0;
        const removed = this.playlist.splice(0, drop);
        this.currentIndex -= drop;
        if (this._crossfadeSession) {
            this._crossfadeSession.nextIndex -= drop;
        }
        if (this._shuffleRemaining) {
            for (let i = 0; i < removed.length; i++) {
                this._shuffleRemaining.delete(this._songKey(removed[i], i));
            }
        }
        return drop;
    }

    /** Record a queue operation while keeping the operation log bounded. */
    _recordQueueOp(op) {
        const MAX_QUEUE_OPS = 200;
        this.queueOperations.push(op);
        if (this.queueOperations.length > MAX_QUEUE_OPS) {
            this.queueOperations.splice(0, this.queueOperations.length - MAX_QUEUE_OPS);
        }
    }

    updateNowPlaying(song) {
        this.currentSong = song;
        // Track changes belong to the player, not a physical crossfade deck.
        window.dispatchEvent(new CustomEvent('rainy:now-playing', { detail: { player: this, song } }));
        this.nowPlayingTitle.textContent = song.title;

        // Swap in the choreographed light show for this song, if one exists
        // (library songs only — preview/transient tracks clear any previous score/lyrics)
        if (this.lightShow) {
            this.lightShow.setTrack(this._lightShowTrack(song));
            if (this._isLightShowRunning()) {
                if (song.id != null && !song.videoId && !song.transient) this.lightShow.loadScript(song.id);
                else this.lightShow.clearScript();
            } else if (song.id == null || song.videoId || song.transient) {
                this.lightShow.clearScript();
            }
        }

        // Render clickable artist links in player bar (deduplicated)
        const _splitP = (window.Utils && window.Utils.splitArtists) ? window.Utils.splitArtists : (raw) => { const seen=new Set(); const out=[]; for(const p of String(raw||'Unknown Artist').split(',')){const n=p.trim(); if(!n)continue; const k=n.toLowerCase(); if(!seen.has(k)){seen.add(k); out.push(n);} } return out.length?out:['Unknown Artist']; };
        const artistNames = _splitP(song.artist || 'Unknown Artist');
        const artistLinksHtml = artistNames.map(name => `<span class="song-artist-link" data-artist="${Utils.escapeHtml(name)}">${Utils.escapeHtml(name)}</span>`).join(', ');
        this.nowPlayingArtist.innerHTML = artistLinksHtml;

        // Update cover art if available
        const coverUrl = this._coverUrl(song);
        if (coverUrl) {
            this.nowPlayingArtwork.innerHTML = `<img src="${coverUrl}" alt="Cover" loading="lazy">`;
        } else if (song.cover_url) {
            // Preview/discover tracks carry a remote cover URL
            this.nowPlayingArtwork.innerHTML = `<img src="${song.cover_url}" alt="Cover" loading="lazy" referrerpolicy="no-referrer">`;
        } else {
            this.nowPlayingArtwork.innerHTML = `<svg data-icon="music-note" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
            </svg>`;
        }

        // Use setTimeout to ensure DOM has updated before checking overflow
        setTimeout(() => {
            this.nowPlayingTitle.originalHTML = null;
            this.nowPlayingArtist.originalHTML = null;
            this.checkOverflow(this.nowPlayingTitle);
            this.checkOverflow(this.nowPlayingArtist);
        }, 0);

        // Update document title
        document.title = `${song.title} - ${song.artist} | Rainy`;

        // Push to Media Session API (lock screen / OS media controls)
        if (this.mediaSession) this.mediaSession.updateMetadata(song);

        // Track real listening time for this song (library songs AND external
        // radio/mix preview tracks). This is also called to merely refresh the
        // UI for the same song (metadata edit, leaving controller mode), which
        // must NOT start a second listen.
        const sameListen = song.id != null
            ? this._listenTracker.songId === Number(song.id)
            : (!!song.videoId && this._listenTracker.externalId === song.videoId);
        if ((song.id != null || song.videoId) && !sameListen) {
            this._startListenTracking(song);
        }

        // Update fullscreen view if active
        if (this.fsContainer && !this.fsContainer.classList.contains('hidden')) {
            this.updateFullscreenView();
        }

        // Update playing state in library
        if (window.app) {
            window.app.updatePlayingState(!song.videoId ? song.id : null);
        }

        // Update reaction buttons (init if needed, then update)
        this.ensureLikedDataInitialized().then(() => {
            this.updateReactionButtons();
        }).catch(() => {
            // Even on error, try to update buttons with whatever state we have
            this.updateReactionButtons();
        });
    }

    checkOverflow(element) {
        const parent = element.parentElement;

        // Reset classes and styles
        element.classList.remove('scrolling');
        element.style.removeProperty('--scroll-distance');
        element.style.removeProperty('--scroll-duration');

        // Restore original HTML content
        if (!element.originalHTML) {
            element.originalHTML = element.innerHTML;
        } else {
            element.innerHTML = element.originalHTML;
        }

        if (element.scrollWidth > element.clientWidth) {
            // Add separator as part of base text (using non-breaking spaces for consistent width)
            const baseHtml = element.originalHTML + '&nbsp;&nbsp;&nbsp;•&nbsp;&nbsp;&nbsp;';
            element.innerHTML = baseHtml;

            // Measure the exact width of the base text
            const baseWidth = element.scrollWidth;

            // Now duplicate for seamless loop
            element.innerHTML = baseHtml + baseHtml;

            const duration = baseWidth / 30; // 30px per second speed

            element.style.setProperty('--scroll-duration', `${Math.max(duration, 5)}s`);
            element.classList.add('scrolling');

            // Add mask to parent when scrolling
            parent.style.maskImage = 'linear-gradient(to right, transparent 0px, black 12px, black calc(100% - 12px), transparent 100%)';
            parent.style.webkitMaskImage = 'linear-gradient(to right, transparent 0px, black 12px, black calc(100% - 12px), transparent 100%)';
        } else {
            element.originalHTML = null;
            // Remove mask when not scrolling
            parent.style.removeProperty('mask-image');
            parent.style.removeProperty('-webkit-mask-image');
        }
    }

    togglePlayPause() {
        if (this.isControllerMode) {
            // Say which one: a toggle sent on a stale icon does the opposite
            // of what was clicked.
            const playing = !!this._controllerState?.is_playing;
            this._controllerEcho({ is_playing: !playing });
            this._controllerCommand(playing ? 'pause' : 'play');
            return;
        }
        if (this.currentIndex === -1 && this.playlist.length > 0) {
            this.playSong(0);
            return;
        }

        if (this.isPlaying) {
            this._cancelCrossfade();
            this.audio.pause();
        } else if (window.listenModule?.blocksPlayback) {
            // Listening with a host who paused: only the host starts it again.
            window.listenModule.onPlayBlocked();
        } else {
            this.audio.play().catch(err => Logger.error('Play error:', err));
        }
    }

    playPrevious() {
        if (this.isControllerMode) { this._controllerCommand('previous'); return; }
        this._cancelCrossfade();
        if (this.audio.currentTime > 3) {
            // If more than 3 seconds into song, restart it
            this.audio.currentTime = 0;
            return;
        }

        let newIndex = this.currentIndex - 1;

        if (newIndex < 0) {
            if (this.repeatMode === 'all') {
                newIndex = this.playlist.length - 1;
            } else {
                newIndex = 0;
            }
        }

        this._autoAdvance = true;
        this.playSong(newIndex);
    }

    /**
     * Endless mixes: while a Smart Mix plays, top the queue up with songs that
     * follow on from the current sound, so the mix never simply runs out.
     * Resolves once any in-flight top-up has landed (safe to await anywhere).
     */
    _maybeExtendMix() {
        const ctx = this.playbackContext;
        if (ctx?.type === 'radio') return this.radio.extend();
        if (!ctx || ctx.type !== 'smartmix' || !ctx.endless) return Promise.resolve();
        if (this._extendPromise) return this._extendPromise;
        if (this.playlist.length - this.currentIndex > 4) return Promise.resolve();

        const playlist = this.playlist;
        this._extendPromise = (async () => {
            try {
                const recent = playlist.map(s => s?.id).filter(Number.isInteger);
                const res = await fetch('/api/smartmix/more', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ mix_id: ctx.id, recent_ids: recent, limit: 15 }),
                });
                if (!res.ok) return;
                const data = await res.json();
                // Ignore the answer if the listener moved on to something else.
                if (this.playlist !== playlist || this.playbackContext !== ctx) return;
                const have = new Set(recent);
                const fresh = (data.songs || []).filter(s => !have.has(s.id));
                if (!fresh.length) return;
                this.playlist.push(...fresh);
                fresh.forEach((s, i) =>
                    this._shuffleRemaining?.add(this._songKey(s, this.playlist.length - fresh.length + i)));
                this._trimPlayedHistory(50);
                this.renderFullscreenQueue();
            } catch (err) {
                Logger.warn('Could not extend mix:', err);
            } finally {
                this._extendPromise = null;
            }
        })();
        return this._extendPromise;
    }

    async playNext() {
        if (this.isControllerMode) { this._controllerCommand('next'); return; }
        this._cancelCrossfade();
        if (!this.playlist.length) return;
        // A song left early steers the radio away from its artist.
        if (!this.audio.ended) this.radio.noteSkip(this.currentSong, this.audio.currentTime || 0);
        await this._maybeExtendMix();

        if (this.isShuffle) {
            await this._ensureTempoMap();
        }

        let newIndex = this.currentIndex + 1;

        if (this.isShuffle) {
            newIndex = this._pickShuffleIndex();
        }

        if (newIndex < 0) return;

        if (newIndex >= this.playlist.length) {
            if (this.repeatMode === 'all') {
                newIndex = 0;
            } else {
                // End of playlist
                return;
            }
        }

        this._autoAdvance = true;
        this.playSong(newIndex);
    }

    _pickShuffleIndex() {
        if (!this._shuffleRemaining) this._resetShuffleCycle();
        // Candidate pool = songs not yet played this cycle. Stale keys from
        // removed queue entries don't count towards the cycle.
        let exclude = new Set();
        let remainingCount = 0;
        this.playlist.forEach((song, index) => {
            if (this._shuffleRemaining.has(this._songKey(song, index))) {
                remainingCount += 1;
            } else {
                exclude.add(index);
            }
        });
        if (remainingCount === 0) {
            // Every song has played once this cycle. Start a fresh cycle only
            // with repeat-all; otherwise let the playlist end like the
            // sequential mode does.
            if (this.repeatMode !== 'all') return -1;
            this._resetShuffleCycle();
            exclude = new Set();
        }
        return pickBpmAwareShuffleIndex(
            this.playlist,
            this.currentIndex,
            this.tempoBySongId,
            Math.random,
            exclude,
        );
    }

    /** Stable identity for a queue entry (survives queue reorders/inserts). */
    _songKey(song, index) {
        if (!song) return `i:${index}`;
        return String(song.id ?? song.videoId ?? `i:${index}`);
    }

    /** Start a fresh shuffle cycle covering every song in the queue once. */
    _resetShuffleCycle() {
        this._shuffleRemaining = new Set(
            this.playlist.map((song, index) => this._songKey(song, index)),
        );
    }

    /** Remove a song from the current cycle once it has started playing. */
    _markShufflePlayed(index) {
        const song = this.playlist[index];
        if (!song || !this._shuffleRemaining) return;
        this._shuffleRemaining.delete(this._songKey(song, index));
    }

    async _ensureTempoMap() {
        if (this._tempoMapLoaded) return this.tempoBySongId;
        if (this._tempoMapPromise) return this._tempoMapPromise;

        this._tempoMapPromise = useMusicService().tempoMap()
            .then(result => {
                if (result.error) {
                    Logger.warn('Tempo map unavailable, using normal shuffle:', result.error);
                    return this.tempoBySongId;
                }

                for (const entry of (result.value?.tempos || [])) {
                    const bpm = Number(entry?.tempo_bpm);
                    if (entry?.song_id != null && Number.isFinite(bpm) && bpm > 0) {
                        this.tempoBySongId.set(String(entry.song_id), bpm);
                    }
                }
                return this.tempoBySongId;
            })
            .catch(error => {
                Logger.warn('Tempo map unavailable, using normal shuffle:', error);
                return this.tempoBySongId;
            })
            .finally(() => {
                // Do not keep retrying on every timeupdate if an older server
                // has no feature table yet. Missing data already has a safe
                // random-shuffle fallback.
                this._tempoMapLoaded = true;
                this._tempoMapPromise = null;
            });

        return this._tempoMapPromise;
    }

    toggleShuffle() {
        if (this.isControllerMode) {
            const enabled = !this._controllerState?.is_shuffled;
            this._controllerEcho({ is_shuffled: enabled });
            this._controllerCommand('shuffle', { enabled });
            return;
        }
        this.isShuffle = !this.isShuffle;
        if (this.isShuffle) {
            this._ensureTempoMap();
            this._resetShuffleCycle();
            this._markShufflePlayed(this.currentIndex);
        } else {
            this._shuffleRemaining = null;
        }
        const color = this.isShuffle ? 'var(--accent-primary)' : '';
        const fill = this.isShuffle ? 'var(--accent-primary)' : '';

        this.shuffleBtn.style.color = color;
        this.shuffleBtn.querySelector('svg').style.fill = fill;
        this.shuffleBtn.setAttribute('aria-pressed', String(this.isShuffle));

        if (this.fsShuffleBtn) {
            this.fsShuffleBtn.style.color = color;
            this.fsShuffleBtn.querySelector('svg').style.fill = fill;
            this.fsShuffleBtn.setAttribute('aria-pressed', String(this.isShuffle));
        }
    }

    toggleRepeat() {
        if (this.isControllerMode) {
            const order = ['none', 'all', 'one'];
            const current = normalizeRepeat(this._controllerState?.repeat_mode);
            const next = order[(order.indexOf(current) + 1) % order.length];
            this._controllerEcho({ repeat_mode: next });
            this._controllerCommand('repeat', { mode: next });
            return;
        }
        const modes = ['none', 'all', 'one'];
        const currentModeIndex = modes.indexOf(this.repeatMode);
        this.repeatMode = modes[(currentModeIndex + 1) % modes.length];

        // Update button appearance
        const updateBtn = (btn) => {
            if (!btn) return;
            const svg = btn.querySelector('svg');
            const baseLoopPath = 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z';

            switch (this.repeatMode) {
                case 'none':
                    svg.style.fill = '';
                    btn.title = t('Repeat Off');
                    btn.setAttribute('aria-pressed', 'false');
                    btn.setAttribute('aria-label', t('Repeat off'));
                    svg.innerHTML = `<path d="${baseLoopPath}" />`;
                    break;
                case 'all':
                    svg.style.fill = 'var(--accent-primary)';
                    btn.title = t('Repeat All');
                    btn.setAttribute('aria-pressed', 'true');
                    btn.setAttribute('aria-label', t('Repeat all'));
                    svg.innerHTML = `<path d="${baseLoopPath}" /><circle cx="12" cy="12" r="2" />`;
                    break;
                case 'one':
                    svg.style.fill = 'var(--accent-primary)';
                    btn.title = t('Repeat One');
                    btn.setAttribute('aria-pressed', 'true');
                    btn.setAttribute('aria-label', t('Repeat one'));
                    // Add the "1" inside
                    svg.innerHTML = `<path d="${baseLoopPath}" /><path d="M13 15V9h-1l-2 1v1h1.5v4H13z" />`;
                    break;
            }
        };

        updateBtn(this.repeatBtn);
        updateBtn(this.fsRepeatBtn);
    }

    /* ========================================================================
       A-B Repeat (Section Loop)
       Click once to set point A (start), again to set point B (end) and start
       looping, a third time to clear. Great for practicing a solo/riff or
       replaying a favorite section of a song.
       ======================================================================== */
    handleAbRepeatClick() {
        if (!this.audio || !this.audio.duration) {
            window.showToast?.('Play a song first to use A-B repeat', 'info');
            return;
        }

        const now = this.audio.currentTime;

        if (this.abPointA === null) {
            // First click: set point A
            this.abPointA = now;
            this.abPointB = null;
            window.showToast?.(t('A-B repeat: start set at {time}', { time: this.formatTime(now) }), 'info');
        } else if (this.abPointB === null) {
            // Second click: set point B
            if (now <= this.abPointA + 0.5) {
                // Too close / before A — treat as resetting A
                this.abPointA = now;
                window.showToast?.(t('A-B repeat: start moved to {time}', { time: this.formatTime(now) }), 'info');
            } else {
                this.abPointB = now;
                // Jump back to A so the loop starts cleanly
                this.audio.currentTime = this.abPointA;
                if (this.audio.paused) this.audio.play().catch(() => {});
                window.showToast?.(
                    t('Looping {from} → {to}', { from: this.formatTime(this.abPointA), to: this.formatTime(this.abPointB) }),
                    'success'
                );
            }
        } else {
            // Third click: clear the loop
            this.clearAbRepeat();
            window.showToast?.('A-B repeat cleared', 'info');
            return;
        }

        this.updateAbRepeatUI();
    }

    clearAbRepeat() {
        this.abPointA = null;
        this.abPointB = null;
        this.updateAbRepeatUI();
    }

    updateAbRepeatUI() {
        const active = this.abPointA !== null && this.abPointB !== null;

        // Toggle active class on the button
        if (this.abRepeatBtn) {
            this.abRepeatBtn.classList.toggle('active', active);
        }

        // Position the loop-region overlay on the progress bar
        if (this.abLoopRegion) {
            if (active && this.audio.duration) {
                const startPct = (this.abPointA / this.audio.duration) * 100;
                const widthPct = ((this.abPointB - this.abPointA) / this.audio.duration) * 100;
                this.abLoopRegion.style.left = `${startPct}%`;
                this.abLoopRegion.style.width = `${widthPct}%`;
                this.abLoopRegion.classList.remove('hidden');
            } else {
                this.abLoopRegion.classList.add('hidden');
            }
        }
    }

    /**
     * Enforce the A-B loop boundary during playback. Called from timeupdate.
     * When currentTime reaches/exceeds point B, jump back to point A.
     */
    _enforceAbLoop() {
        if (this.abPointA === null || this.abPointB === null) return;
        if (this.audio.currentTime >= this.abPointB) {
            this.audio.currentTime = this.abPointA;
        }
    }

    handleTimeUpdate() {
        // Accumulate real listening time. Runs before the UI guard below so
        // dragging/buffering never starves it (the tracker itself only credits
        // progress that real time could have produced).
        this._tickListenTracking();

        // Don't update time display while buffering or dragging progress
        if (this.isBuffering || this.isDraggingProgress) return;

        // Enforce A-B loop boundary before updating the progress display
        this._enforceAbLoop();

        // Check if we should trigger a crossfade
        this._checkCrossfade();

        // Prefetch the next track's light show score ~10s before the end so
        // track changes land in 'synced' without a network dip.
        if (this.lightShow?.active && this.lightShowActive && !this.lightShow._suspended
            && !this.isShuffle && this.repeatMode !== 'one'
            && Number.isFinite(this.audio.duration) && this.audio.duration > 12) {
            const rem = (this.audio.duration - this.audio.currentTime) / (this.audio.playbackRate || 1);
            if (rem > 0 && rem <= 10) {
                let nextIdx = this.currentIndex + 1;
                if (nextIdx >= this.playlist.length && this.repeatMode === 'all') nextIdx = 0;
                const next = this.playlist[nextIdx];
                if (next && next.id != null && !next.videoId && !next.transient && nextIdx !== this.currentIndex) {
                    this.lightShow.prefetchScript?.(next.id);
                }
            }
        }

        if (this.audio.duration) {
            const percent = (this.audio.currentTime / this.audio.duration) * 100;

            // Main bar
            this.progressFill.style.width = `${percent}%`;
            this.lastDisplayedTime = this.audio.currentTime;
            this.currentTimeEl.textContent = this.formatTime(this.audio.currentTime);

            // Fullscreen bar
            if (this.fsProgressFill) this.fsProgressFill.style.width = `${percent}%`;
            if (this.fsCurrentTimeEl) this.fsCurrentTimeEl.textContent = this.formatTime(this.audio.currentTime);

            // Throttled save of playback state
            const now = Date.now();
            if (now - this.lastSaveTime > this.saveThrottleMs) {
                this.savePlaybackState();
                this.lastSaveTime = now;
            }
        }
    }

    async ensureLikedDataInitialized() {
        if (this.likedInitDone) return;
        try {
            Logger.log('ensureLikedDataInitialized: Loading from API...');
            
            // Load liked and disliked songs from ratings API (source of truth)
            const [likedData, dislikedData] = await Promise.all([
                useRatingService().getLikedIds(),
                useRatingService().getDislikedIds()
            ]);

            Logger.log('ensureLikedDataInitialized: likedData:', likedData);
            Logger.log('ensureLikedDataInitialized: dislikedData:', dislikedData);

            if (!likedData.error && likedData.value && likedData.value.song_ids) {
                // Ensure song_ids are numbers
                this.likedSongIds = new Set(likedData.value.song_ids.map(id => Number(id)));
                Logger.log(`Loaded ${this.likedSongIds.size} liked songs`);
            }
            if (!dislikedData.error && dislikedData.value && dislikedData.value.song_ids) {
                // Ensure song_ids are numbers
                this.dislikedSongIds = new Set(dislikedData.value.song_ids.map(id => Number(id)));
                Logger.log(`Loaded ${this.dislikedSongIds.size} disliked songs`);
            }

            // Also ensure Liked Music playlist exists for UI compatibility
            const playlistData = await usePlaylistService().all();
            if (playlistData.error || !Array.isArray(playlistData.value)) {
                this.likedInitDone = true;
                return;
            }
            const playlists = playlistData.value;
            const liked = playlists.find(p => typeof p.name === 'string' && p.name.toLowerCase() === 'liked music');
            if (liked) {
                this.likedPlaylistId = liked.id;
            } else {
                const created = await usePlaylistService().create('Liked Music', 'like', '#fa586a', true);
                if (created.error) {
                    this.likedInitDone = true;
                    return;
                }
                this.likedPlaylistId = created.value?.id;
                if (window.app) {
                    window.app.loadPlaylists?.();
                }
            }

            this.likedInitDone = true;
            Logger.log('ensureLikedDataInitialized: Done, likedInitDone=true');
        } catch (e) {
            Logger.error('Failed to initialize liked data:', e);
        }
    }

    /**
     * Refresh liked/disliked data from server (useful after playlist changes)
     */
    async refreshLikedData() {
        this.likedInitDone = false;
        await this.ensureLikedDataInitialized();
        this.updateReactionButtons();
    }

    async refreshLikedViewIfNeeded() {
        if (!window.app || !this.likedPlaylistId) return;
        const viewType = useContext().get('current-view-type');
        if (viewType === 'playlist' && window.app.currentPlaylistId === this.likedPlaylistId) {
            await window.app.openPlaylist(this.likedPlaylistId);
        }
    }

    updateReactionButtons() {
        const songId = this.currentSong ? Number(this.currentSong.id) : null;
        const isLiked = songId && this.likedSongIds.has(songId);
        const isDisliked = songId && this.dislikedSongIds.has(songId);

        const setBtnState = (btn, activeColor, active) => {
            if (!btn) return;
            const svg = btn.querySelector('svg');
            if (!svg) return;
            svg.style.fill = active ? activeColor : '';
        };

        setBtnState(this.likeBtn, 'var(--accent-primary)', !!isLiked);
        setBtnState(this.fsLikeBtn, 'var(--accent-primary)', !!isLiked);
        setBtnState(this.dislikeBtn, 'var(--error)', !!isDisliked);
        setBtnState(this.fsDislikeBtn, 'var(--error)', !!isDisliked);
        this.likeBtn?.setAttribute('aria-pressed', String(!!isLiked));
        this.dislikeBtn?.setAttribute('aria-pressed', String(!!isDisliked));
        this.fsLikeBtn?.setAttribute('aria-pressed', String(!!isLiked));
        this.fsDislikeBtn?.setAttribute('aria-pressed', String(!!isDisliked));
        this.updateKeepButtons();
    }

    /**
     * "Add to Your Library" shows while a radio song that isn't in the library
     * plays (a new song the radio brought in), and while a listener hears a
     * song with the host that they do not have yet (see listen.js).
     */
    updateKeepButtons() {
        const song = this.currentSong;
        const radio = !!song && song.radio === true && !song.keepRequested
            && (song.id == null || song.in_library === false);
        const show = radio || !!window.listenModule?.keepable(song?.id);
        this.keepBtn?.classList.toggle('hidden', !show);
        this.fsKeepBtn?.classList.toggle('hidden', !show);
    }

    /** Keep the radio song that is playing: it joins the user's library. */
    async keepCurrentSong() {
        const song = this.getCurrentSong();
        if (!song) return;
        if (song.id != null) return this.keepSong(song);

        // Still playing from the preview stream: keep it once it has landed.
        const state = this.radio.keepWhenReady(song);
        if (state === 'queued') {
            window.showToast?.(t('It will be added to your library when the download finishes'), 'info');
        } else if (state === 'failed') {
            window.showToast?.(t('This song could not be downloaded'), 'error');
        } else {
            window.showToast?.(t('This song is still downloading. Try again in a moment.'), 'info');
        }
        this.updateKeepButtons();
    }

    /** Add a radio song (already downloaded) to the user's library. */
    async keepSong(song) {
        if (!song || song.id == null || this._keeping) return;
        this._keeping = true;
        try {
            const res = await useMusicService().saveToLibrary(song.id);
            if (res.error) {
                Logger.error('Could not keep radio song:', res.error);
                song.keepRequested = false;
                this.updateKeepButtons();
                window.showToast?.(res.error.error || res.error.message || t('Failed to add to Your Library'), 'error');
                return;
            }
            this.markInLibrary(song.id);
            window.listenModule?.markKept(song.id);
            window.showToast?.(t('Added to Your Library'), 'success');
            window.app?.libraryWatcher?.check();
        } finally {
            this._keeping = false;
        }
    }

    /**
     * A radio track that was queued (or already playing from the preview
     * stream) finished downloading: its queue entry becomes the real song.
     * If the preview is playing fine, the audio is left alone and only what
     * the entry *is* changes, so likes, lyrics and history start working.
     * But if the preview was stuck loading (slow or failed YouTube extraction)
     * while the download was in flight, the upgrade alone would leave it
     * spinning forever — so we reload from the now-available local file and
     * resume, letting the track recover on its own once preloaded.
     */
    adoptDownloadedSong(index, song) {
        const entry = this.playlist[index];
        if (!entry) return;
        const isCurrent = index === this.currentIndex;
        // Detect a stalled preview BEFORE overwriting the entry. A healthy
        // preview (enough data, playing, no error) must not be interrupted.
        const audio = this.audio;
        const stuck = isCurrent && !!audio && (
            !!audio.error || this.isBuffering || audio.readyState < 3 ||
            (this.isPlaying && audio.paused));
        const resumeAt = stuck ? (audio.currentTime || 0) : 0;

        delete entry.videoId;
        delete entry.cover_url;
        Object.assign(entry, song, { radio: true });
        if (!isCurrent) return;
        // Keep the running preview listen (same play_id + accumulated seconds)
        // and link it to the newly downloaded song id before updateNowPlaying.
        this._listenTracker.adoptSong(entry);
        this.updateNowPlaying(entry);
        if (this.lyricsActive) this.loadLyrics(entry.id);
        if (stuck) this._recoverCurrentFromLocal(resumeAt);
    }

    /**
     * The current track's preview stream stalled, but its download has landed.
     * Switch the audio to the local file and resume where it left off, so a
     * track that was "loading forever" starts playing by itself.
     */
    _recoverCurrentFromLocal(position = 0) {
        const audio = this.audio;
        const entry = this.playlist[this.currentIndex];
        if (!audio || !entry) return;
        if (this._crossfading) this._cancelCrossfade();
        const url = this._streamUrl(entry);   // now the local stream (id is set)
        const seek = () => {
            if (position > 0 && Number.isFinite(position)) {
                try { audio.currentTime = position; } catch (e) { /* not seekable yet */ }
            }
        };
        audio.addEventListener('loadedmetadata', seek, { once: true });
        audio.src = url;
        audio.load();
        this.handleWaiting();   // show the spinner while the local file buffers
        if (this.isPlaying) {
            audio.play().catch(err => Logger.error('Radio recovery playback error:', err));
        }
    }

    /** A queued song became part of the library (kept, liked, added to a playlist). */
    markInLibrary(songId) {
        for (const s of this.playlist) {
            if (s && s.id === songId && s.in_library === false) s.in_library = true;
        }
        this.updateKeepButtons();
    }

    async toggleLike() {
        const song = this.getCurrentSong();
        if (!song) return;
        if (song.id == null) {
            // A radio track still downloading: nothing to like yet.
            window.showToast?.(t('This song is still downloading. Try again in a moment.'), 'info');
            return;
        }
        await this.ensureLikedDataInitialized();
        if (!this.likedPlaylistId) return;

        // Ensure consistent number type for comparison
        const songId = Number(song.id);
        const isLiked = this.likedSongIds.has(songId);
        const isDisliked = this.dislikedSongIds.has(songId);

        Logger.log(`toggleLike: songId=${songId}, isLiked=${isLiked}, isDisliked=${isDisliked}`);

        try {
            if (isLiked) {
                // Optimistically update UI
                this.likedSongIds.delete(songId);
                this.updateReactionButtons();
                
                // API call - remove from playlist
                Logger.log('Calling playlist.removeSong...');
                const res = await usePlaylistService().removeSong(this.likedPlaylistId, songId);
                if (res.error) {
                    Logger.error('Playlist remove failed:', res.error);
                    // Revert on error
                    this.likedSongIds.add(songId);
                    this.updateReactionButtons();
                    return;
                }
                
                // Sync to ratings table
                Logger.log('Calling ratingService.setRating(null)...');
                const ratingRes = await useRatingService().setRating(songId, null);
                if (ratingRes.error) {
                    Logger.error('Rating removal failed:', ratingRes.error);
                } else {
                    Logger.log('Rating removed successfully');
                }
                window.showToast?.('Removed from Liked Music', 'success');
            } else {
                // Optimistically update UI
                if (isDisliked) {
                    this.dislikedSongIds.delete(songId);
                }
                this.likedSongIds.add(songId);
                this.updateReactionButtons();
                
                // API call - add to playlist
                Logger.log('Calling playlist.addSong...');
                const res = await usePlaylistService().addSong(this.likedPlaylistId, songId);
                if (res.error) {
                    Logger.error('Playlist add failed:', res.error);
                    // Revert on error
                    this.likedSongIds.delete(songId);
                    if (isDisliked) {
                        this.dislikedSongIds.add(songId);
                    }
                    this.updateReactionButtons();
                    return;
                }
                
                // Sync to ratings table
                Logger.log('Calling ratingService.setRating(like)...');
                const ratingRes = await useRatingService().setRating(songId, 'like');
                if (ratingRes.error) {
                    Logger.error('Rating set failed:', ratingRes.error);
                } else {
                    Logger.log('Rating set successfully');
                }
                window.showToast?.(isDisliked ? 'Added to Liked Music and removed dislike' : 'Added to Liked Music', 'success');
                // Liking a radio song keeps it: the server moved it into the library.
                if (song.in_library === false) {
                    this.markInLibrary(songId);
                    window.app?.libraryWatcher?.check();
                }
            }
            
            if (window.app) window.app.loadPlaylists?.();
            await this.refreshLikedViewIfNeeded();
        } catch (e) {
            Logger.error('Toggle like error:', e);
            // Refresh state from server on error
            await this.ensureLikedDataInitialized();
            this.updateReactionButtons();
        }
    }

    async toggleDislike() {
        const song = this.getCurrentSong();
        if (!song) return;
        await this.ensureLikedDataInitialized();
        
        // Ensure consistent number type for comparison
        const songId = Number(song.id);
        const isDisliked = this.dislikedSongIds.has(songId);
        const isLiked = this.likedSongIds.has(songId);

        Logger.log(`toggleDislike: songId=${songId}, isDisliked=${isDisliked}, isLiked=${isLiked}`);

        try {
            if (isDisliked) {
                // Optimistically update UI
                this.dislikedSongIds.delete(songId);
                this.updateReactionButtons();
                
                // API call - remove rating
                Logger.log('Calling ratingService.removeRating...');
                await useRatingService().removeRating(songId);
                Logger.log('Dislike removed successfully');
                window.showToast?.('Removed dislike', 'success');
            } else {
                // Optimistically update UI
                if (isLiked) {
                    this.likedSongIds.delete(songId);
                }
                this.dislikedSongIds.add(songId);
                this.updateReactionButtons();
                
                // API call - set dislike rating
                Logger.log('Calling ratingService.setRating(dislike)...');
                await useRatingService().setRating(songId, 'dislike');
                Logger.log('Dislike set successfully');
                
                // Also remove from playlist if liked
                if (isLiked && this.likedPlaylistId) {
                    Logger.log('Also removing from liked playlist...');
                    await usePlaylistService().removeSong(this.likedPlaylistId, songId);
                }
                
                window.showToast?.(isLiked ? 'Marked as disliked and removed from Liked Music' : 'Marked as disliked', 'success');
            }
            
            if (window.app) window.app.loadPlaylists?.();
            this.refreshLikedViewIfNeeded();
        } catch (e) {
            Logger.error('Toggle dislike error:', e);
            // Refresh state from server on error
            await this.ensureLikedDataInitialized();
            this.updateReactionButtons();
        }
    }

    async toggleLikeForSong(song) {
        if (!song) return;
        await this.ensureLikedDataInitialized();
        if (!this.likedPlaylistId) return;

        const songId = Number(song.id);
        const isLiked = this.likedSongIds.has(songId);
        const isDisliked = this.dislikedSongIds.has(songId);

        try {
            if (isLiked) {
                // Optimistically update UI
                this.likedSongIds.delete(songId);
                this.updateReactionButtons();
                
                // API call
                const res = await usePlaylistService().removeSong(this.likedPlaylistId, songId);
                if (res.error) {
                    // Revert on error
                    this.likedSongIds.add(songId);
                    this.updateReactionButtons();
                    return;
                }
                
                // Sync to ratings table
                const ratingRes = await useRatingService().setRating(songId, null);
                if (ratingRes.error) {
                    Logger.error('Failed to sync rating removal:', ratingRes.error);
                }
                window.showToast?.('Removed from Liked Music', 'success');
            } else {
                // Optimistically update UI
                if (isDisliked) {
                    this.dislikedSongIds.delete(songId);
                }
                this.likedSongIds.add(songId);
                this.updateReactionButtons();
                
                // API call
                const res = await usePlaylistService().addSong(this.likedPlaylistId, songId);
                if (res.error) {
                    // Revert on error
                    this.likedSongIds.delete(songId);
                    if (isDisliked) {
                        this.dislikedSongIds.add(songId);
                    }
                    this.updateReactionButtons();
                    return;
                }
                
                // Sync to ratings table
                const ratingRes = await useRatingService().setRating(songId, 'like');
                if (ratingRes.error) {
                    Logger.error('Failed to sync rating:', ratingRes.error);
                }
                window.showToast?.(isDisliked ? 'Added to Liked Music and removed dislike' : 'Added to Liked Music', 'success');
                // Liking a radio song keeps it: the server moved it into the library.
                if (song.in_library === false) {
                    this.markInLibrary(songId);
                    window.app?.libraryWatcher?.check();
                }
            }
            
            if (window.app) window.app.loadPlaylists?.();
            await this.refreshLikedViewIfNeeded();
        } catch (e) {
            Logger.error('Toggle like for song error:', e);
            // Refresh state from server on error
            await this.ensureLikedDataInitialized();
            this.updateReactionButtons();
        }
    }

    async toggleDislikeForSong(song) {
        if (!song) return;
        await this.ensureLikedDataInitialized();
        
        const songId = Number(song.id);
        const isDisliked = this.dislikedSongIds.has(songId);
        const isLiked = this.likedSongIds.has(songId);

        try {
            if (isDisliked) {
                // Optimistically update UI
                this.dislikedSongIds.delete(songId);
                this.updateReactionButtons();
                
                // API call
                await useRatingService().removeRating(songId);
                window.showToast?.('Removed dislike', 'success');
            } else {
                // Optimistically update UI
                if (isLiked) {
                    this.likedSongIds.delete(songId);
                }
                this.dislikedSongIds.add(songId);
                this.updateReactionButtons();
                
                // API call
                await useRatingService().setRating(songId, 'dislike');
                
                // Also remove from playlist if liked
                if (isLiked && this.likedPlaylistId) {
                    await usePlaylistService().removeSong(this.likedPlaylistId, songId);
                }
                
                window.showToast?.(isLiked ? 'Marked as disliked and removed from Liked Music' : 'Marked as disliked', 'success');
            }
            
            if (window.app) window.app.loadPlaylists?.();
            this.refreshLikedViewIfNeeded();
        } catch (e) {
            Logger.error('Toggle dislike for song error:', e);
            // Refresh state from server on error
            await this.ensureLikedDataInitialized();
            this.updateReactionButtons();
        }
    }

    handleMetadataLoaded() {
        const timeStr = this.formatTime(this.audio.duration);
        this.totalTimeEl.textContent = timeStr;
        if (this.fsTotalTimeEl) this.fsTotalTimeEl.textContent = timeStr;
    }

    handleEnded() {
        // `ended` is also the background-tab fallback: requestAnimationFrame
        // can be suspended while the media clock continues to run.
        const fade = this._crossfadeSession;
        if (fade) {
            if (fade.started && !this.crossfadeAudio.paused && !this.crossfadeAudio.ended) {
                this._completeCrossfade(fade.nextIndex, fade.nextSong);
                return;
            }
            // The next stream never became playable. Let normal auto-advance
            // take over rather than swallowing ended and locking the player.
            this._cancelCrossfade();
        }

        // Finalise the listen of the song that just ended
        this._flushListenTracking();

        if (this.repeatMode === 'one') {
            // Each loop is its own listen
            this._startListenTracking(this.currentSong);
            this.audio.currentTime = 0;
            this.audio.play();
        } else {
            this.playNext();
        }
    }

    handlePlay() {
        // Whatever started it (a song that begins, a media key), a listener
        // whose host is paused does not play: back to paused.
        if (window.listenModule?.blocksPlayback) {
            this.audio.pause();
            window.listenModule.onPlayBlocked();
            return;
        }
        this.isPlaying = true;
        // Re-anchor so the pause gap isn't counted as listening
        this._listenTracker.sync(this.audio.currentTime || 0);

        // Resume the shared AudioContext (EQ / light show) if it was suspended
        // (browsers suspend it on pause/tab-switch). Once createMediaElementSource
        // is wired, ALL audio routes through the graph — suspended = silence.
        peekAudioGraph(this.audio)?.resume();

        this.iconPlay.classList.add('hidden');
        this.iconPause.classList.remove('hidden');
        this.playPauseBtn?.setAttribute('aria-label', t('Pause'));
        this.playPauseBtn?.setAttribute('aria-pressed', 'true');
        this.nowPlayingArtwork.classList.add('playing');
        window.app?.updatePlayingState(this.currentSong && !this.currentSong.videoId ? this.currentSong.id : null);
        // Tell the other devices now rather than on the next beat
        this._connectHeartbeat();

        // Sync Media Session playback state
        if (this.mediaSession) this.mediaSession.updatePlaybackState();

        // Pause discover preview audio if it exists and is playing
        const discoverPreviewAudio = document.getElementById('discover-preview-audio');
        if (discoverPreviewAudio && !discoverPreviewAudio.paused) {
            discoverPreviewAudio.pause();
            const previewPlayBtn = document.getElementById('preview-play-btn');
            if (previewPlayBtn) {
                previewPlayBtn.innerHTML = '<svg data-icon="play" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
            }
        }

        // Fullscreen update
        if (this.fsIconPlay) this.fsIconPlay.classList.add('hidden');
        if (this.fsIconPause) this.fsIconPause.classList.remove('hidden');

        // Resume synced lyrics karaoke loop if fullscreen lyrics are visible
        if (this.lyricsActive && !this.fsContainer?.classList.contains('hidden')
            && Array.isArray(this.lyricsData?.synced) && this.lyricsData.synced.length) {
            this._startLyricsFillLoop();
        }
    }

    handlePause() {
        this.isPlaying = false;
        this._stopLyricsFillLoop();
        // Cancel any in-progress crossfade so the secondary audio doesn't
        // keep playing while the user has paused.
        // But DON'T cancel if the song ended naturally — the browser fires
        // `pause` right before `ended`, and the crossfade is handling the
        // transition. audio.ended is true in that case.
        if (this._crossfading && !this.audio.ended) this._cancelCrossfade();
        this._listenTracker.checkpoint();
        this._listenTracker.sync(this.audio.currentTime || 0);
        this.iconPlay.classList.remove('hidden');
        this.iconPause.classList.add('hidden');
        this.playPauseBtn?.setAttribute('aria-label', t('Play'));
        this.playPauseBtn?.setAttribute('aria-pressed', 'false');
        this.nowPlayingArtwork.classList.remove('playing');
        window.app?.updatePlayingState(null);

        // Sync Media Session playback state
        if (this.mediaSession) this.mediaSession.updatePlaybackState();

        // Fullscreen update
        if (this.fsIconPlay) this.fsIconPlay.classList.remove('hidden');
        if (this.fsIconPause) this.fsIconPause.classList.add('hidden');

        // Tell the other devices now rather than on the next beat (not for
        // the pause the browser fires on its way to the next track)
        if (!this.audio.ended) this._connectHeartbeat();
    }

    handleError(e) {
        Logger.error('Audio error:', e);
        this.isBuffering = false;
        // An error must not leave the loading spinner up forever (it reads as
        // "infinite loading"). Restore the play/pause icon; if this is a radio
        // preview whose download lands later, adoptDownloadedSong recovers it.
        this.iconLoading.classList.add('hidden');
        this.nowPlayingArtwork.classList.remove('buffering');
        if (this.isPlaying) {
            this.iconPause.classList.remove('hidden');
        } else {
            this.iconPlay.classList.remove('hidden');
        }
    }

    handleWaiting() {
        // Audio is waiting for data (buffering)
        this.isBuffering = true;
        Logger.log('Audio buffering...');
        this.nowPlayingArtwork.classList.add('buffering');
        // Show loading spinner, hide play/pause icons
        this.iconPlay.classList.add('hidden');
        this.iconPause.classList.add('hidden');
        this.iconLoading.classList.remove('hidden');
        // Freeze time display
        this.currentTimeEl.textContent = this.formatTime(this.lastDisplayedTime);
    }

    handleCanPlay() {
        // Audio has enough data to play
        if (this.isBuffering) {
            this.isBuffering = false;
            // Hide spinner, restore appropriate icon
            this.iconLoading.classList.add('hidden');
            if (this.isPlaying) {
                this.iconPause.classList.remove('hidden');
            } else {
                this.iconPlay.classList.remove('hidden');
            }
            this.currentTimeEl.textContent = this.formatTime(this.lastDisplayedTime);
        }
        this.nowPlayingArtwork.classList.remove('buffering');
    }

    getProgressPercent(e, bar) {
        const rect = bar.getBoundingClientRect();
        let clientX = e.clientX;
        if (e.touches && e.touches.length > 0) {
            clientX = e.touches[0].clientX;
        }
        const offset = clientX - rect.left;
        return Math.max(0, Math.min(1, offset / rect.width));
    }

    /** Length of the song on the progress bar: the controlled device's while there is one. */
    get _progressDuration() {
        return (this.isControllerMode ? this._controllerState?.duration : this.audio?.duration) || 0;
    }

    /** Go to a position, on the controlled device while there is one. */
    seekTo(seconds) {
        const duration = this._progressDuration;
        const position = Math.max(0, duration ? Math.min(duration, seconds) : seconds);
        if (this.isControllerMode) {
            if (!duration) return;
            const whole = Math.floor(position);
            this._controllerEcho({ position: whole, state_age: 0 });
            this._controllerCommand('seek', { position: whole });
        } else if (this.audio) {
            this.audio.currentTime = position;
        }
    }

    /** Skip forward or, with a negative number, back. */
    seekBy(seconds) {
        const now = this.isControllerMode
            ? connectLivePosition(this._controllerState, this._controllerStateAt)
            : this.audio?.currentTime || 0;
        this.seekTo(now + seconds);
    }

    _startProgressDrag(e, bar) {
        if (!this._progressDuration) return;
        this.isDraggingProgress = true;
        this._progressDragRemote = this.isControllerMode;
        this.activeProgressBar = bar;
        bar.classList.add('dragging');
        this._moveProgressDrag(e);
        e.preventDefault();
    }

    _moveProgressDrag(e) {
        const bar = this.activeProgressBar;
        if (!this.isDraggingProgress || !bar) return;
        const percent = this.getProgressPercent(e, bar);
        this._progressDragPercent = percent;
        const dragTime = percent * this._progressDuration;
        this.lastDisplayedTime = dragTime;

        const fill = bar.querySelector('.progress-fill') || bar.querySelector('.fs-progress-fill');
        if (fill) fill.style.width = `${percent * 100}%`;

        const timeEl = bar === this.fsProgressBar ? this.fsCurrentTimeEl : this.currentTimeEl;
        if (timeEl) timeEl.textContent = this.formatTime(dragTime);
    }

    /** Seek to where the drag got to (a touch that ends carries no position). */
    _endProgressDrag() {
        if (!this.isDraggingProgress) return;
        this.isDraggingProgress = false;
        this.activeProgressBar?.classList.remove('dragging');
        this.activeProgressBar = null;
        // Taking or losing control meanwhile put another song on the bar.
        const duration = this._progressDuration;
        if (duration && this._progressDragRemote === this.isControllerMode) {
            this.seekTo(this._progressDragPercent * duration);
        }
    }

    handleVolumeChange(e) {
        if (this.isControllerMode) { this._controllerCommand('volume', { volume: Number(e.target.value) }); return; }
        this.setVolume(e.target.value / 100);
    }

    toggleFsVolumePopover() {
        if (!this.fsVolumePopover) return;
        const isHidden = this.fsVolumePopover.classList.contains('hidden');
        if (isHidden) {
            this.fsVolumePopover.classList.remove('hidden');
        } else {
            this.fsVolumePopover.classList.add('hidden');
        }
    }

    handleFsVolumeChange(e) {
        if (this.isControllerMode) { this._controllerCommand('volume', { volume: Number(e.target.value) }); return; }
        this.setVolume(e.target.value / 100);
    }

    formatTime(seconds) {
        if (isNaN(seconds)) return '0:00';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    }

    getCurrentSong() {
        if (this.currentIndex >= 0 && this.currentIndex < this.playlist.length) {
            return this.playlist[this.currentIndex];
        }
        return null;
    }

    /**
     * Open the library song menu (the "three dots" one) for the song that is
     * playing, anchored where the cover was right-clicked.
     * @param {MouseEvent} e
     */
    showCurrentSongMenu(e) {
        e.preventDefault();
        e.stopPropagation();
        if (this.isControllerMode) return;

        const song = this.getCurrentSong();
        // Radio/preview tracks have no library row until their download lands
        if (!song || song.id == null) return;

        /** @type {import('./components/songContextMenu.js').SongContextMenu} */
        const menu = document.querySelector('rainy-song-context-menu');
        if (!menu) return;

        const full = window.app?.librarySongs?.find(s => String(s.id) === String(song.id)) ?? song;
        menu.setCurrentSong({
            id: full.id,
            title: full.title,
            artist: full.artist,
            album: full.album || '',
            duration: Number(full.duration) || 0,
            cover_path: full.cover_path || null,
            genre: full.genre || null,
            in_library: song.in_library,
        });
        menu.show({ x: e.clientX, y: e.clientY });
    }

    /** Re-apply the effective fullscreen mode (`standard` | `modern`) when the fullscreen player is open. */
    _syncFullscreenMode() {
        if (!this.fsContainer || this.fsContainer.classList.contains('hidden')) return;
        let mode = 'standard';
        if (window.app && window.app.user && window.app.user.preferences) {
            let prefs = window.app.user.preferences;
            if (typeof prefs === 'string') {
                try { prefs = JSON.parse(prefs); } catch (e) { prefs = null; }
            }
            if (prefs && prefs.fullscreen_mode) mode = prefs.fullscreen_mode;
        }
        const theme = THEMES[document.documentElement.getAttribute('data-theme')];
        if (theme && (theme.fullscreen === 'standard' || theme.fullscreen === 'modern')) mode = theme.fullscreen;
        this.fsContainer.classList.remove('mode-modern', 'mode-standard');
        this.fsContainer.classList.add(`mode-${mode}`);
    }

    toggleFullscreen() {
        if (!this.fsContainer) return;

        const isHidden = this.fsContainer.classList.contains('hidden');
        if (isHidden) {
            // Apply mode class
            let mode = 'standard'; // Default for new/no-pref accounts — keep in sync with settings default
            let swap = false;
            if (window.app && window.app.user && window.app.user.preferences) {
                let prefs = window.app.user.preferences;
                if (typeof prefs === 'string') {
                    try {
                        prefs = JSON.parse(prefs);
                    } catch (e) { }
                }
                if (prefs && prefs.fullscreen_mode) {
                    mode = prefs.fullscreen_mode;
                }
                if (prefs && typeof prefs.fullscreen_swap_sides !== 'undefined') {
                    swap = !!prefs.fullscreen_swap_sides;
                }
                if (prefs && prefs.lyrics_effect) {
                    this.lyricsEffect = prefs.lyrics_effect;
                }
            }

            // A UI theme drawn for one full player wears it whatever the user picked (docs/THEMES.md).
            const theme = THEMES[document.documentElement.getAttribute('data-theme')];
            if (theme && (theme.fullscreen === 'standard' || theme.fullscreen === 'modern')) mode = theme.fullscreen;
            // Remove existing mode classes
            this.fsContainer.classList.remove('mode-modern', 'mode-standard');
            this.fsContainer.classList.add(`mode-${mode}`);
            // `layout-swapped` is the album-art-left / queue-right layout, which is now
            // the default; the 'Swap image and queue' setting flips back to the other one.
            this.fsContainer.classList.toggle('layout-swapped', !swap);
            this._applyLyricsFxClass();

            clearTimeout(this._fsCloseTimer);
            this._fsCloseTimer = null;
            this.fsContainer.classList.remove('hidden');
            // Trigger reflow
            void this.fsContainer.offsetWidth;
            this.fsContainer.classList.add('active');
            if (this.fsVolumePopover) this.fsVolumePopover.classList.add('hidden');
            this.updateFullscreenView();
            if (this._fsQueueDirty) this.renderFullscreenQueue();

            // Resume light show if it was active
            if (this.lightShowActive && this.lightShow) {
                this.lightShow.resume();
            }

            // Resume the lyrics karaoke fill loop if the panel is open with synced lyrics
            if (this.lyricsActive && Array.isArray(this.lyricsData?.synced) && this.lyricsData.synced.length) {
                this.updateActiveLyricLine();
                this.updateLyricFill();
                if (this.isPlaying) this._startLyricsFillLoop();
            }
        } else {
            this.fsContainer.classList.remove('active');
            this._stopLyricsFillLoop();
            if (this.lightShow) {
                this.lightShow.suspend?.();
                this.lightShow.closeEnvMenu?.();
            }
            // Wait for transition to finish
            clearTimeout(this._fsCloseTimer);
            this._fsCloseTimer = setTimeout(() => {
                this._fsCloseTimer = null;
                this.fsContainer.classList.add('hidden');
                // Clean up classes
                this.fsContainer.classList.remove('mode-modern', 'mode-standard');
                this.fsContainer.classList.remove('layout-swapped');
            }, 300);
            if (this.fsVolumePopover) this.fsVolumePopover.classList.add('hidden');
        }
    }

    /** True when the light show is actively running (not stopped or suspended). */
    _isLightShowRunning() {
        if (!this.lightShow) return false;
        if (this.lightShow._suspended) return false;
        if (this.lightShowActive === false || this.lightShow.active === false) return false;
        return this.lightShowActive === true || this.lightShow.active === true
            || (this.lightShowActive === undefined && this.lightShow.active === undefined);
    }

    /** What the light show's environments may show of a song (cover, title). */
    _lightShowTrack(song) {
        return {
            id: song.id ?? null,
            title: song.title || '',
            artist: song.artist || '',
            cover: this._coverUrl(song) || song.cover_url || null,
            transient: !!song.transient,
        };
    }

    toggleLightShow() {
        this.lightShowActive = !this.lightShowActive;

        if (this.lightShowActive) {
            if (this.fsLightShowBtn) this.fsLightShowBtn.classList.add('active');

            if (!this.lightShow) {
                this.lightShow = new LightShowEngine({
                    canvas: this.fsLightShowCanvas,
                    backdrop: this.fsBackdrop,
                    container: this.fsContainer,
                    isPlaying: () => this.isPlaying
                });
            }
            this.lightShow.start(this.audio);
            if (this.currentSong) {
                this.lightShow.setTrack(this._lightShowTrack(this.currentSong));
                if (this.currentSong.id != null && !this.currentSong.videoId && !this.currentSong.transient) {
                    this.lightShow.loadScript(this.currentSong.id);
                } else {
                    this.lightShow.clearScript();
                }
            }
            window.showToast?.('Light show enabled', 'success');
        } else {
            if (this.fsLightShowBtn) this.fsLightShowBtn.classList.remove('active');
            if (this.lightShow) this.lightShow.stop();

            // Reset backdrop to stylesheet defaults so UI themes regain their opacity/filter.
            if (this.fsBackdrop) {
                this.fsBackdrop.style.removeProperty('transform');
                this.fsBackdrop.style.removeProperty('opacity');
            }
            window.showToast?.('Light show disabled', 'info');
        }
    }

    toggleLyrics() {
        this.lyricsActive = !this.lyricsActive;

        if (this.fsContainer) this.fsContainer.classList.toggle('lyrics-active', this.lyricsActive);

        if (this.lyricsActive) {
            this._applyLyricsFxClass();
            if (this.currentSong) {
                if (this.lyricsSongId === this.currentSong.id && this.lyricsData) {
                    this.renderLyrics();
                } else {
                    this.loadLyrics(this.currentSong.id);
                }
            }
        } else {
            this._stopLyricsFillLoop();
        }
    }

    _showLyricsEmpty(message, buttonLabel = 'Retry search') {
        this._stopLyricsFillLoop();
        this._activeWordEls = null;
        if (!this.fsLyricsContent) return;
        this.fsLyricsContent.innerHTML =
            `<div class="fs-lyrics-empty">${t(message)}</div>` +
            `<button class="fs-lyrics-retry" type="button">${t(buttonLabel)}</button>`;
        const btn = this.fsLyricsContent.querySelector('.fs-lyrics-retry');
        if (btn) {
            btn.addEventListener('click', () => {
                if (this.lyricsSongId != null) this.loadLyrics(this.lyricsSongId, true);
            });
        }
    }

    _showLyricsNotFetched() {
        this._showLyricsEmpty('Lyrics haven’t been fetched yet', 'Fetch lyrics');
    }

    /** Forget the cached word-sync state so the next lyrics load re-requests timings (lyrics were replaced). */
    invalidateLyricsAnalysis() {
        this._lyricsAnalysisSongId = null;
        clearTimeout(this._wordTimesPoll);
    }

    async loadLyrics(songId, refresh = false) {
        if (refresh) this.invalidateLyricsAnalysis();
        this._stopLyricsFillLoop();
        if (this._envelopeAbort) {
            this._envelopeAbort.abort();
            this._envelopeAbort = null;
        }
        this.lyricsSongId = songId;
        this.lyricsData = null;
        this.activeLyricIndex = -1;
        this._activeWordEls = null;
        this._slideWordFracs = null;
        this._lyricsWordTimes = null;
        this._lyricsWordEnds = null;
        this._lyricsAnalysis = null;

        if (this.fsLyricsContent) {
            this.fsLyricsContent.innerHTML = `<div class="fs-lyrics-loading">${t('Loading lyrics…')}</div>`;
        }
        if (this.fsLyricsScroll) this.fsLyricsScroll.scrollTop = 0;

        try {
            const url = `/api/music/song/${songId}/lyrics${refresh ? '?refresh=1' : ''}`;
            const res = await fetch(url);
            if (this.lyricsSongId !== songId) return; // Song changed mid-request

            if (!res.ok) {
                let state = 'not_found';
                try {
                    const err = await res.json();
                    if (err && err.state) state = err.state;
                } catch (_) { }
                if (state === 'not_fetched' && !refresh) {
                    this._showLyricsNotFetched();
                } else {
                    this._showLyricsEmpty('No lyrics found for this song');
                }
                return;
            }

            const data = await res.json();
            if (this.lyricsSongId !== songId) return;

            this.lyricsData = data.lyrics || null;
            this.renderLyrics();
        } catch (err) {
            Logger.error('Lyrics load error:', err);
            if (this.lyricsSongId === songId) {
                this._showLyricsEmpty('Could not load lyrics');
            }
        }
    }

    renderLyrics() {
        if (!this.fsLyricsContent) return;

        const data = this.lyricsData;
        if (!data) return;

        const escape = window.escapeHtml || ((s) => s);

        if (Array.isArray(data.synced) && data.synced.length) {
            const synced = data.synced;
            for (let i = 0; i < synced.length; i++) {
                synced[i].end = i + 1 < synced.length
                    ? synced[i + 1].time
                    : synced[i].time + 4;
                synced[i].on = synced[i].time;
            }
            this._applyLineBounds();

            const wordMode = this.lyricsEffect === 'word' || this.lyricsEffect === 'slide';
            const lineInner = (text) => {
                if (!wordMode) return escape(text || '♪');
                return this._lineWords(text)
                    .map(w => `<span class="fs-lyric-word">${escape(w)}</span>`)
                    .join(' ');
            };

            this.fsLyricsContent.innerHTML = synced.map((line, i) =>
                `<div class="fs-lyric-line" data-index="${i}" data-time="${line.time}">${lineInner(line.text)}</div>`
            ).join('');

            this.fsLyricsContent.querySelectorAll('.fs-lyric-line').forEach(el => {
                el.addEventListener('click', () => {
                    const line = this.lyricsData.synced[Number(el.dataset.index)];
                    const t = line ? (line.on ?? line.time) : parseFloat(el.dataset.time);
                    if (!isNaN(t)) {
                        this.seekTo(t);
                        if (!this.isControllerMode) this.audio.play().catch(() => {});
                        else if (!this.isPlaying) this.togglePlayPause();
                    }
                });
            });

            this.activeLyricIndex = -1;
            this.updateActiveLyricLine();
            this.updateLyricFill();
            if (this.lyricsActive && this.isPlaying) this._startLyricsFillLoop();
            this._maybeStartAudioAnalysis();
        } else if (data.plain) {
            this._stopLyricsFillLoop();
            this._activeWordEls = null;
            this.fsLyricsContent.innerHTML = escape(data.plain)
                .split('\n')
                .map(line => `<div class="fs-lyric-line static">${line || '&nbsp;'}</div>`)
                .join('');
        } else {
            this._stopLyricsFillLoop();
            this._showLyricsEmpty('No lyrics found for this song');
        }
    }

    updateActiveLyricLine() {
        if (!this.lyricsActive || !this.lyricsData || !this.fsLyricsContent) return;
        const lines = this.lyricsData.synced;
        if (!Array.isArray(lines) || !lines.length) return;

        const t = this.audio.currentTime;
        let lo = 0, hi = lines.length - 1, idx = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if ((lines[mid].on ?? lines[mid].time) <= t) {
                idx = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }

        if (idx === this.activeLyricIndex) return;
        this.activeLyricIndex = idx;

        const els = this.fsLyricsContent.children;
        for (let i = 0; i < els.length; i++) {
            els[i].classList.toggle('active', i === idx);
        }

        const activeEl = idx >= 0 ? els[idx] : null;
        this._activeWordEls = activeEl
            ? Array.from(activeEl.querySelectorAll('.fs-lyric-word'))
            : null;
        this._activeWordLit = -1;
        this._slideWordFracs = null;
        this._slideFracsDirty = true;
        this._slideSnap = true;

        const scrollEl = this.fsLyricsScroll;
        const lineEl = idx >= 0 ? els[idx] : null;
        if (scrollEl && lineEl) {
            const scrollRect = scrollEl.getBoundingClientRect();
            const lineRect = lineEl.getBoundingClientRect();
            const target = scrollEl.scrollTop + (lineRect.top - scrollRect.top)
                - scrollEl.clientHeight / 2 + lineRect.height / 2;
            scrollEl.scrollTo({ top: target, behavior: 'smooth' });
        }
    }

    updateLyricFill() {
        if (!this.lyricsActive || !this.lyricsData || !this.fsLyricsContent) return;
        if (this.lyricsEffect === 'default') return;

        const idx = this.activeLyricIndex;
        const lines = this.lyricsData.synced;
        if (!Array.isArray(lines) || idx < 0 || idx >= lines.length) return;

        const line = lines[idx];
        const start = line.time;
        const end = line.end != null ? line.end : start + 4;
        const dur = end - start;
        const t = this.audio.currentTime;
        let p = dur > 0 ? (t - start) / dur : 1;
        if (p < 0) p = 0;
        else if (p > 1) p = 1;

        const el = this.fsLyricsContent.children[idx];
        if (!el) return;

        if (this.lyricsEffect === 'slide') {
            let target = p;
            const synced = this._slideSyncedProgress(idx, t, line);
            if (synced != null) target = synced;
            let cur = this._slideP;
            if (cur == null || this._slideSnap) {
                cur = target;
                this._slideSnap = false;
            } else {
                cur += (target - cur) * 0.3;
                if (Math.abs(target - cur) < 0.0005) cur = target;
            }
            this._slideP = cur;
            el.style.setProperty('--p', `${(cur * 100).toFixed(2)}%`);
        } else if (this.lyricsEffect === 'word') {
            const words = this._activeWordEls;
            if (!words || !words.length) return;

            let lit;
            const wt = this._lyricsWordTimes && this._lyricsWordTimes[idx];
            if (wt && wt.length === words.length) {
                lit = 0;
                for (let i = 0; i < wt.length; i++) {
                    if (t >= wt[i]) lit = i + 1;
                    else break;
                }
            } else {
                lit = Math.min(words.length, Math.round(p * words.length));
            }

            if (lit === this._activeWordLit) return;
            this._activeWordLit = lit;
            for (let i = 0; i < words.length; i++) {
                words[i].classList.toggle('lit', i < lit);
            }
        }
    }

    _slideSyncedProgress(idx, t, line) {
        const wt = this._lyricsWordTimes && this._lyricsWordTimes[idx];
        const words = this._activeWordEls;
        if (!Array.isArray(wt) || !words || wt.length !== words.length) return null;

        if (this._slideFracsDirty || !this._slideWordFracs || this._slideWordFracs.length !== words.length) {
            this._measureSlideWordFracs();
            if (!this._slideWordFracs) return null;
        }
        const fracs = this._slideWordFracs;
        const n = wt.length;
        const ends = this._lyricsWordEnds && this._lyricsWordEnds[idx];

        if (t <= wt[0]) return 0;
        let i = 0;
        while (i + 1 < n && t >= wt[i + 1]) i++;

        let nextT;
        if (ends && Number.isFinite(ends[i]) && ends[i] > wt[i]) {
            nextT = ends[i];
        } else if (i + 1 < n) {
            nextT = wt[i + 1];
        } else {
            nextT = wt[i] + this._estimateWordSpan(wt);
        }
        if (line.end != null && nextT > line.end) nextT = line.end;
        if (nextT <= wt[i]) nextT = wt[i] + 0.001;

        const from = i > 0 ? fracs[i - 1] : 0;
        const to = i === n - 1 ? 1 : fracs[i];
        let u = (t - wt[i]) / (nextT - wt[i]);
        if (u < 0) u = 0;
        else if (u > 1) u = 1;
        return from + (to - from) * u;
    }

    _estimateWordSpan(wt) {
        const n = wt.length;
        if (n < 2) return 0.6;
        const gaps = [];
        for (let k = 1; k < n; k++) gaps.push(wt[k] - wt[k - 1]);
        gaps.sort((a, b) => a - b);
        const med = gaps[Math.floor(gaps.length / 2)];
        return med > 0 ? med : 0.6;
    }

    _measureSlideWordFracs() {
        this._slideWordFracs = null;
        this._slideFracsDirty = false;
        const words = this._activeWordEls;
        const el = this.activeLyricIndex >= 0 && this.fsLyricsContent
            ? this.fsLyricsContent.children[this.activeLyricIndex]
            : null;
        if (!el || !words || !words.length) return;
        const lineRect = el.getBoundingClientRect();
        if (!lineRect.width) return;
        const fracs = new Array(words.length);
        let prev = 0;
        for (let i = 0; i < words.length; i++) {
            const r = words[i].getBoundingClientRect();
            let f = (r.right - lineRect.left) / lineRect.width;
            if (f < prev) f = prev;
            if (f > 1) f = 1;
            fracs[i] = f;
            prev = f;
        }
        this._slideWordFracs = fracs;
    }

    _applyLyricsFxClass() {
        if (!this.fsContainer) return;
        this.fsContainer.classList.remove('lyrics-fx-default', 'lyrics-fx-word', 'lyrics-fx-slide');
        this.fsContainer.classList.add(`lyrics-fx-${this.lyricsEffect || 'default'}`);
    }

    setLyricsEffect(mode) {
        const next = (mode === 'word' || mode === 'slide') ? mode : 'default';
        if (next === this.lyricsEffect) {
            this._applyLyricsFxClass();
            return;
        }
        this.lyricsEffect = next;
        this._applyLyricsFxClass();
        if (this.lyricsActive && this.lyricsData && Array.isArray(this.lyricsData.synced)) {
            this.renderLyrics();
        }
    }

    _lineWords(text) {
        const words = (text || '').trim().split(/\s+/).filter(Boolean);
        return words.length ? words : ['♪'];
    }

    _lineWordCount(text) {
        return this._lineWords(text).length;
    }

    _maybeStartAudioAnalysis() {
        if (this.lyricsEffect !== 'word' && this.lyricsEffect !== 'slide') return;
        if (!this.currentSong || !this.lyricsData || !Array.isArray(this.lyricsData.synced)) return;
        this._ensureAudioAnalysis();
    }

    _ensureAudioAnalysis() {
        const id = this.currentSong && this.currentSong.id;
        if (id == null) return;
        if (this._lyricsAnalysisSongId === id) return;
        if (this._lyricsAnalysisPromise) return;

        this._lyricsAnalysisPromise = (async () => {
            try {
                // Best: server-side forced alignment (Whisper). Fallback: client envelope.
                Logger.log(`[lyrics] song ${id}: requesting server word-times (effect=${this.lyricsEffect})`);
                const status = await this._fetchServerWordTimes(id);
                if (status === 'ready') {
                    Logger.log(`[lyrics] song ${id}: using server (Whisper) word-times`);
                } else if (status === 'pending') {
                    Logger.log(`[lyrics] song ${id}: server alignment pending — waiting for Whisper word-times`);
                } else if (status === 'unavailable' && this.currentSong?.id === id) {
                    Logger.log(`[lyrics] song ${id}: server word-times unavailable — falling back to client envelope analyzer`);
                    await this._fetchEnvelopeAnalysis(id);
                }
            } finally {
                if (this.currentSong?.id === id) this._lyricsAnalysisSongId = id;
                this._lyricsAnalysisPromise = null;
            }
        })();
    }

    async _fetchServerWordTimes(id, attempt = 0) {
        if (this.currentSong?.id !== id) return 'aborted';
        try {
            const res = await fetch(`/api/music/song/${id}/lyrics-words`);
            if (!res.ok) {
                Logger.log(`[lyrics] song ${id}: /lyrics-words HTTP ${res.status}`);
                return 'unavailable';
            }
            const data = await res.json();
            const words = data && data.words;
            const lines = this.lyricsData && this.lyricsData.synced;
            if (this.currentSong?.id !== id) return 'aborted';
            if (data && data.pending) {
                // The server is aligning this song right now: keep the estimate
                // running and swap the exact times in when they land (do not
                // download the full audio a second time for envelope analysis).
                this._pollServerWordTimes(id, attempt);
                return 'pending';
            }
            if (!Array.isArray(words) || !Array.isArray(lines) || words.length !== lines.length) {
                Logger.log(`[lyrics] song ${id}: server shape mismatch (words=${Array.isArray(words) ? words.length : 'n/a'}, lines=${Array.isArray(lines) ? lines.length : 'n/a'})`);
                return 'unavailable';
            }
            this._ingestWordTimes(words);
            this._lyricsAnalysis = { source: 'whisper' };
            if (attempt > 0) Logger.log(`[lyrics] song ${id}: exact word-times arrived — switching from the estimate`);
            return 'ready';
        } catch (err) {
            Logger.log(`[lyrics] song ${id}: /lyrics-words fetch error:`, err && err.message ? err.message : err);
            return 'unavailable';
        }
    }

    _pollServerWordTimes(id, attempt) {
        clearTimeout(this._wordTimesPoll);
        if (attempt >= 60) return;
        this._wordTimesPoll = setTimeout(() => {
            if (this.currentSong?.id === id) this._fetchServerWordTimes(id, attempt + 1);
        }, attempt < 5 ? 3000 : 6000);
    }

    async _fetchEnvelopeAnalysis(id) {
        if (this._envelopeAbort) {
            this._envelopeAbort.abort();
            this._envelopeAbort = null;
        }
        const controller = new AbortController();
        this._envelopeAbort = controller;
        try {
            const res = await fetch(`/api/music/stream/${id}`, { signal: controller.signal });
            if (!res.ok) throw new Error(`stream ${res.status}`);
            const buf = await res.arrayBuffer();
            if (controller.signal.aborted || this.currentSong?.id !== id) return;
            const analysis = await this._computeEnvelope(buf);
            if (controller.signal.aborted || this.currentSong?.id !== id) return;
            this._lyricsAnalysis = analysis;
            if (analysis) {
                this._buildAllWordTimes();
                Logger.log(`[lyrics] song ${id}: client envelope analyzer ready`);
            } else {
                Logger.log(`[lyrics] song ${id}: client envelope analyzer produced nothing`);
            }
        } catch (err) {
            if (err?.name === 'AbortError') return;
            Logger.log('[lyrics] envelope analysis unavailable:', err && err.message ? err.message : err);
        } finally {
            if (this._envelopeAbort === controller) this._envelopeAbort = null;
        }
    }

    async _computeEnvelope(arrayBuffer) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        const ctx = new Ctx();
        try {
            let audioBuffer;
            try {
                audioBuffer = await ctx.decodeAudioData(arrayBuffer);
            } catch (e) {
                return null;
            }

            const sr = audioBuffer.sampleRate;
            const ch = audioBuffer.getChannelData(0);
            const hop = 1024;
            const n = Math.floor(ch.length / hop);
            const env = new Float32Array(n);
            for (let i = 0; i < n; i++) {
                const off = i * hop;
                const endP = Math.min(off + hop, ch.length);
                let sum = 0;
                for (let j = off; j < endP; j++) {
                    const v = ch[j];
                    sum += v * v;
                }
                env[i] = Math.sqrt(sum / (endP - off));
            }

            const sm = new Float32Array(n);
            for (let i = 0; i < n; i++) {
                let s = 0, c = 0;
                for (let k = -1; k <= 1; k++) {
                    const ii = i + k;
                    if (ii >= 0 && ii < n) { s += env[ii]; c++; }
                }
                sm[i] = s / c;
            }
            return { env: sm, hop, sr };
        } finally {
            ctx.close().catch(() => {});
        }
    }

    _ingestWordTimes(words) {
        const starts = new Array(words.length);
        const ends = new Array(words.length);
        let hasEnds = false;
        for (let i = 0; i < words.length; i++) {
            const line = words[i];
            if (Array.isArray(line) && line.length && Array.isArray(line[0])) {
                starts[i] = line.map(p => p[0]);
                ends[i] = line.map(p => p[1]);
                hasEnds = true;
            } else {
                starts[i] = line;
                ends[i] = null;
            }
        }
        this._lyricsWordTimes = starts;
        this._lyricsWordEnds = hasEnds ? ends : null;
        this._applyLineBounds();
        this._normalizeWordTimes();
    }

    /**
     * LRC times run ~0.15 s ahead of the voice, so the last word of a line is
     * often still being sung when the next line's LRC time arrives. With aligned
     * word ends we know when it really finishes: keep the line active until then
     * (at most MAX_HOLD past the next LRC time) and let its last word use that time.
     */
    _applyLineBounds() {
        const synced = this.lyricsData && this.lyricsData.synced;
        const ends = this._lyricsWordEnds;
        if (!Array.isArray(synced) || !Array.isArray(ends)) return;
        const MAX_HOLD = 0.9;
        for (let i = 1; i < synced.length; i++) {
            const line = synced[i];
            const prev = synced[i - 1];
            const prevEnds = ends[i - 1];
            let on = line.time;
            if (Array.isArray(prevEnds) && prevEnds.length) {
                const lastEnd = prevEnds[prevEnds.length - 1];
                if (Number.isFinite(lastEnd)) on = Math.max(on, Math.min(lastEnd, line.time + MAX_HOLD));
            }
            on = Math.max(on, (prev.on ?? prev.time) + 0.01);
            line.on = on;
            prev.end = Math.max(on, prev.time + 0.3);
        }
    }

    _normalizeWordTimes() {
        const synced = this.lyricsData && this.lyricsData.synced;
        const all = this._lyricsWordTimes;
        if (!Array.isArray(synced) || !Array.isArray(all)) return;
        const endsAll = this._lyricsWordEnds;
        const MARGIN = 0.25;
        const GAP = 0.03;
        for (let i = 0; i < all.length && i < synced.length; i++) {
            const wt = all[i];
            const line = synced[i];
            if (!Array.isArray(wt) || !wt.length || !line) continue;
            const hardEnd = line.end != null ? line.end : line.time + 4;
            let cap = hardEnd - MARGIN;
            for (let k = wt.length - 1; k >= 0; k--) {
                if (wt[k] > cap) wt[k] = cap;
                cap = wt[k] - GAP;
            }
            const ends = endsAll && endsAll[i];
            if (Array.isArray(ends)) {
                for (let k = 0; k < ends.length; k++) {
                    const upper = k + 1 < wt.length ? wt[k + 1] : hardEnd;
                    let e = ends[k];
                    if (!Number.isFinite(e) || e < wt[k]) e = wt[k];
                    if (e > upper) e = upper;
                    ends[k] = e;
                }
            }
        }
    }

    _buildAllWordTimes() {
        const lines = this.lyricsData && this.lyricsData.synced;
        if (!this._lyricsAnalysis || !Array.isArray(lines)) {
            this._lyricsWordTimes = null;
            this._lyricsWordEnds = null;
            return;
        }
        this._lyricsWordTimes = lines.map(line =>
            this._computeLineWordTimes(line, this._lineWordCount(line.text)));
        this._lyricsWordEnds = null;
        this._normalizeWordTimes();
    }

    _computeLineWordTimes(line, wordCount) {
        const a = this._lyricsAnalysis;
        if (!a || wordCount <= 0) return null;
        if (wordCount === 1) return [line.time];

        const { env, hop, sr } = a;
        const end = line.end != null ? line.end : line.time + 4;
        let i0 = Math.floor(line.time * sr / hop);
        let i1 = Math.floor(end * sr / hop);
        if (i0 < 0) i0 = 0;
        if (i1 > env.length - 1) i1 = env.length - 1;
        if (i1 <= i0) return null;

        let max = 0;
        for (let i = i0; i <= i1; i++) if (env[i] > max) max = env[i];
        if (max <= 0) return null;

        const thr = max * 0.12;
        const voiced = [];
        for (let i = i0; i <= i1; i++) {
            if (env[i] >= thr) voiced.push((i * hop) / sr);
        }
        if (voiced.length < wordCount) return null;

        const times = new Array(wordCount);
        for (let k = 0; k < wordCount; k++) {
            const pos = Math.round((k * (voiced.length - 1)) / (wordCount - 1));
            times[k] = voiced[pos];
        }
        return times;
    }

    _startLyricsFillLoop() {
        if (this._lyricsFillRAF) return;
        const tick = () => {
            this.updateActiveLyricLine();
            this.updateLyricFill();
            this._lyricsFillRAF = requestAnimationFrame(tick);
        };
        this._lyricsFillRAF = requestAnimationFrame(tick);
    }

    _stopLyricsFillLoop() {
        if (this._lyricsFillRAF) {
            cancelAnimationFrame(this._lyricsFillRAF);
            this._lyricsFillRAF = null;
        }
    }

    updateFullscreenView() {
        // While controlling another device the fullscreen player shows that
        // device's song, not the local one parked underneath. Painting the
        // local cover here left it up until the remote's cover changed.
        if (this._controllerTarget) {
            if (this._controllerState) {
                this._controllerCoverSrc = undefined;
                this._mirrorControllerState(this._controllerState);
            }
            this.renderFullscreenQueue();
            return;
        }
        if (!this.currentSong) return;

        const song = this.currentSong;

        // Update Info
        if (this.fsTitle) this.fsTitle.textContent = song.title;
        if (this.fsArtist) this.fsArtist.textContent = song.artist;

        // Update Artwork
        if (this.fsArtwork) {
            const coverUrl = this._coverUrl(song);
            if (coverUrl) {
                const imgHtml = `<img src="${coverUrl}" alt="Cover">`;
                this.fsArtwork.innerHTML = imgHtml;
                // Update backdrop
                if (this.fsBackdrop) {
                    this.fsBackdrop.style.backgroundImage = `url('${coverUrl}')`;
                }
            } else if (song.cover_url) {
                // Preview/discover tracks carry a remote cover URL
                const imgHtml = `<img src="${song.cover_url}" alt="Cover" loading="lazy" referrerpolicy="no-referrer">`;
                this.fsArtwork.innerHTML = imgHtml;
                if (this.fsBackdrop) {
                    this.fsBackdrop.style.backgroundImage = `url('${song.cover_url}')`;
                }
            } else {
                this.fsArtwork.innerHTML = `<svg data-icon="music-note" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>`;
                if (this.fsBackdrop) {
                    this.fsBackdrop.style.backgroundImage = 'none';
                    this.fsBackdrop.style.backgroundColor = 'var(--bg-primary)';
                }
            }
        }

        // Render Queue
        this.renderFullscreenQueue();
    }

    _bindFsQueueDelegation() {
        if (!this.fsQueueList || this._fsQueueDelegated) return;
        this._fsQueueDelegated = true;

        // Play song on click, or open context menu on menu button click
        this.fsQueueList.addEventListener('click', (e) => {
            const menuBtn = e.target.closest('.fs-queue-menu-btn');
            if (menuBtn && this.fsQueueList.contains(menuBtn)) {
                e.stopPropagation();
                const index = parseInt(menuBtn.dataset.index);
                this.showQueueContextMenu(e, index);
                return;
            }
            const item = e.target.closest('.fs-queue-item');
            if (!item || !this.fsQueueList.contains(item)) return;
            if (e.target.closest('.fs-queue-drag-handle')) return;
            const index = parseInt(item.dataset.index);
            this.playSong(index);
        });

        // Right-click context menu
        this.fsQueueList.addEventListener('contextmenu', (e) => {
            const item = e.target.closest('.fs-queue-item');
            if (!item || !this.fsQueueList.contains(item)) return;
            e.preventDefault();
            const index = parseInt(item.dataset.index);
            this.showQueueContextMenu(e, index);
        });

        // Drag and drop reordering (delegated)
        this.fsQueueList.addEventListener('dragstart', (e) => {
            const item = e.target.closest('.fs-queue-item');
            if (!item || !this.fsQueueList.contains(item)) return;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', item.dataset.index);
            item.classList.add('dragging');
            this.draggedIndex = parseInt(item.dataset.index);
        });

        this.fsQueueList.addEventListener('dragend', (e) => {
            const item = e.target.closest('.fs-queue-item');
            if (item) item.classList.remove('dragging');
            this.fsQueueList.querySelectorAll('.fs-queue-item').forEach(i => {
                i.classList.remove('drag-over', 'drag-over-top', 'drag-over-bottom');
            });
            this._dragOverItem = null;
            this.draggedIndex = null;
        });

        this.fsQueueList.addEventListener('dragover', (e) => {
            const item = e.target.closest('.fs-queue-item');
            if (!item || !this.fsQueueList.contains(item)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';

            if (this._dragOverItem && this._dragOverItem !== item) {
                this._dragOverItem.classList.remove('drag-over', 'drag-over-top', 'drag-over-bottom');
            }
            this._dragOverItem = item;

            const rect = item.getBoundingClientRect();
            const midY = rect.top + rect.height / 2;

            item.classList.remove('drag-over-top', 'drag-over-bottom');
            if (e.clientY < midY) {
                item.classList.add('drag-over-top');
            } else {
                item.classList.add('drag-over-bottom');
            }
        });

        this.fsQueueList.addEventListener('dragleave', (e) => {
            const item = e.target.closest('.fs-queue-item');
            if (!item || !this.fsQueueList.contains(item)) return;
            if (e.relatedTarget && item.contains(e.relatedTarget)) return;
            item.classList.remove('drag-over', 'drag-over-top', 'drag-over-bottom');
            if (this._dragOverItem === item) this._dragOverItem = null;
        });

        this.fsQueueList.addEventListener('drop', (e) => {
            const item = e.target.closest('.fs-queue-item');
            if (!item || !this.fsQueueList.contains(item)) return;
            e.preventDefault();
            item.classList.remove('drag-over', 'drag-over-top', 'drag-over-bottom');
            this._dragOverItem = null;

            const fromIndex = parseInt(e.dataTransfer.getData('text/plain'));
            let toIndex = parseInt(item.dataset.index);

            const rect = item.getBoundingClientRect();
            const midY = rect.top + rect.height / 2;
            if (e.clientY > midY && toIndex < this.playlist.length - 1) {
                toIndex++;
            }

            if (!isNaN(fromIndex) && !isNaN(toIndex) && fromIndex !== toIndex) {
                this.moveSongInQueue(fromIndex, toIndex);
            }
        });
    }

    renderFullscreenQueue() {
        if (!this.fsQueueList) return;
        if (this.fsContainer?.classList.contains('hidden')) {
            this._fsQueueDirty = true;
            return;
        }
        this._fsQueueDirty = false;
        this._bindFsQueueDelegation();

        const html = this.playlist.map((song, index) => {
            const isActive = index === this.currentIndex;
            const coverUrl = this._coverUrl(song);
            const coverHtml = coverUrl
                ? `<img src="${coverUrl}" alt="Cover" loading="lazy">`
                : song.cover_url
                    ? `<img src="${song.cover_url}" alt="Cover" loading="lazy" referrerpolicy="no-referrer">`
                    : `<svg data-icon="music-note" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>`;

            return `
                <div class="fs-queue-item ${isActive ? 'active' : ''}" data-index="${index}" data-song-id="${song.id}" draggable="true">
                    <div class="fs-queue-drag-handle" title="${t('Drag to reorder')}">
                        <svg data-icon="drag-indicator" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M11 18c0 1.1-.9 2-2 2s-2-.9-2-2 .9-2 2-2 2 .9 2 2zm-2-8c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0-6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm6 4c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/>
                        </svg>
                    </div>
                    <div class="fs-queue-cover">${coverHtml}</div>
                    <div class="fs-queue-info">
                        <div class="fs-queue-title">${window.escapeHtml ? window.escapeHtml(song.title) : song.title}</div>
                        <div class="fs-queue-artist">${window.escapeHtml ? window.escapeHtml(song.artist) : song.artist}</div>
                    </div>
                    <div class="fs-queue-duration">${this.formatTime(song.duration)}</div>
                    <button class="fs-queue-menu-btn" data-index="${index}" title="${t('More options')}">
                        <svg data-icon="more-vert" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/>
                        </svg>
                    </button>
                </div>
            `;
        }).join('');

        this.fsQueueList.innerHTML = html;

        // Scroll to current song
        const activeItem = this.fsQueueList.querySelector('.active');
        if (activeItem) {
            setTimeout(() => {
                activeItem.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 100);
        }
    }

    /**
     * Show context menu for queue item
     * @param {Event} e - The click/contextmenu event
     * @param {number} index - Index of the song in the queue
     */
    showQueueContextMenu(e, index) {
        this.hideQueueContextMenu();

        const song = this.playlist[index];
        if (!song) return;

        const songId = Number(song.id);
        const isLiked = this.likedSongIds.has(songId);
        const isDisliked = this.dislikedSongIds.has(songId);

        const menu = document.createElement('div');
        menu.id = 'fs-queue-context-menu';
        menu.className = 'fs-queue-context-menu';
        menu.innerHTML = `
            <div class="fs-queue-menu-item" data-action="play" data-index="${index}">
                <svg data-icon="play" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M8 5v14l11-7z"/>
                </svg>
                <span>${t('Play Now')}</span>
            </div>
            <div class="fs-queue-menu-item" data-action="playnext" data-index="${index}">
                <svg data-icon="queue-play-next" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M6 3v18l8.5-6L6 9zm2 4.83l3.5 2.5L8 13.16zM16 6h5v2h-5zm0 4h5v2h-5zm0 4h5v2h-5z"/>
                </svg>
                <span>${t('Play Next')}</span>
            </div>
            <div class="fs-queue-menu-item" data-action="addqueue" data-index="${index}">
                <svg data-icon="add" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>
                </svg>
                <span>${t('Add to Queue')}</span>
            </div>
            <div class="fs-queue-menu-item ${isLiked ? 'active liked' : ''}" data-action="like" data-index="${index}">
                <svg data-icon="thumb-up" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 7.83V19c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73z"/>
                </svg>
                <span>${isLiked ? t('Unlike') : t('Like')}</span>
            </div>
            <div class="fs-queue-menu-item ${isDisliked ? 'active disliked' : ''}" data-action="dislike" data-index="${index}">
                <svg data-icon="thumb-down" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 7.83V19c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73z" transform="rotate(180 12 12)"/>
                </svg>
                <span>${isDisliked ? t('Undislike') : t('Dislike')}</span>
            </div>
            <div class="fs-queue-menu-item danger" data-action="remove" data-index="${index}">
                <svg data-icon="remove" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M19 13H5v-2h14v2z"/>
                </svg>
                <span>${t('Remove from Queue')}</span>
            </div>
        `;

        menu.style.position = 'fixed';
        menu.style.left = `${e.clientX}px`;
        menu.style.top = `${e.clientY}px`;
        menu.style.zIndex = '3000';

        document.body.appendChild(menu);

        const rect = menu.getBoundingClientRect();
        if (rect.right > window.innerWidth) {
            menu.style.left = `${window.innerWidth - rect.width - 10}px`;
        }
        if (rect.bottom > window.innerHeight) {
            menu.style.top = `${window.innerHeight - rect.height - 10}px`;
        }

        menu.querySelectorAll('.fs-queue-menu-item').forEach(item => {
            item.addEventListener('click', () => {
                const action = item.dataset.action;
                const idx = parseInt(item.dataset.index);
                const songItem = this.playlist[idx];

                if (action === 'play') {
                    this.playSong(idx);
                } else if (action === 'like') {
                    this.toggleLikeForSong(songItem);
                } else if (action === 'dislike') {
                    this.toggleDislikeForSong(songItem);
                } else if (action === 'remove') {
                    this.removeFromQueue(idx);
                }

                this.hideQueueContextMenu();
            });
        });

        this._queueMenuOutsideHandler = () => this.hideQueueContextMenu();
        this._queueMenuTimer = setTimeout(() => {
            this._queueMenuTimer = null;
            if (this._queueMenuOutsideHandler) {
                document.addEventListener('click', this._queueMenuOutsideHandler, { once: true });
            }
        }, 10);
    }

    /**
     * Hide the queue context menu
     */
    hideQueueContextMenu() {
        clearTimeout(this._queueMenuTimer);
        this._queueMenuTimer = null;
        if (this._queueMenuOutsideHandler) {
            document.removeEventListener('click', this._queueMenuOutsideHandler);
            this._queueMenuOutsideHandler = null;
        }
        const menu = document.getElementById('fs-queue-context-menu');
        if (menu) {
            menu.remove();
        }
    }

    /**
     * Move a song in the queue (for drag and drop reordering)
     * @param {number} fromIndex - Current index of the song
     * @param {number} toIndex - Target index to move to
     */
    moveSongInQueue(fromIndex, toIndex) {
        if (this._blockedWhileControlling()) return;
        if (fromIndex < 0 || fromIndex >= this.playlist.length) return;
        if (toIndex < 0 || toIndex >= this.playlist.length) return;
        if (fromIndex === toIndex) return;

        // Get the song being moved
        const song = this.playlist[fromIndex];

        // Record the operation
        this._recordQueueOp({
            action: 'move',
            songId: song.id,
            fromPosition: fromIndex,
            toPosition: toIndex
        });

        // Remove from old position
        this.playlist.splice(fromIndex, 1);

        // Insert at new position
        this.playlist.splice(toIndex, 0, song);

        // Adjust current index if needed
        if (fromIndex === this.currentIndex) {
            // Moved the currently playing song
            this.currentIndex = toIndex;
        } else if (fromIndex < this.currentIndex && toIndex >= this.currentIndex) {
            // Moved a song from before current to after current
            this.currentIndex--;
        } else if (fromIndex > this.currentIndex && toIndex <= this.currentIndex) {
            // Moved a song from after current to before current
            this.currentIndex++;
        }

        // Mark queue as modified
        this.queueModified = true;
        this.savePlaybackState();

        // Re-render the queue
        this.renderFullscreenQueue();

        Logger.log(`Moved song from position ${fromIndex} to ${toIndex}`);
    }

    /**
     * Remove a song from the queue
     * @param {number} index - Index of the song to remove
     */
    removeFromQueue(index) {
        if (this._blockedWhileControlling()) return;
        if (index < 0 || index >= this.playlist.length) return;
        if (this.playlist.length <= 1) {
            // Don't remove the last song
            Logger.warn('Cannot remove the only song in queue');
            return;
        }

        // Record the operation before removing
        const removedSong = this.playlist[index];
        this._recordQueueOp({
            action: 'remove',
            songId: removedSong.id,
            position: index
        });

        // Remove the song from playlist
        this.playlist.splice(index, 1);

        // Adjust current index if needed
        if (index < this.currentIndex) {
            // Removed song was before current, shift index down
            this.currentIndex--;
        } else if (index === this.currentIndex) {
            // Removed the current song
            if (this.currentIndex >= this.playlist.length) {
                this.currentIndex = this.playlist.length - 1;
            }
            // Start playing the song that took its place
            if (this.playlist.length > 0) {
                this.playSong(this.currentIndex);
            }
        }

        // Mark queue as modified (for localStorage persistence)
        this.queueModified = true;

        // Save the modified queue
        this.savePlaybackState();

        // Re-render the queue
        this.renderFullscreenQueue();

        Logger.log('Removed song at index', index, 'from queue');
    }

    /**
     * Add a song to the end of the queue.
     * @param {Object} song - The song object to add
     */
    addToQueue(song) {
        if (!song || this._blockedWhileControlling()) return;
        this.playlist.push(song);
        // Newly queued songs join the current shuffle cycle too.
        if (this._shuffleRemaining) {
            this._shuffleRemaining.add(this._songKey(song, this.playlist.length - 1));
        }
        this.queueModified = true;
        this._recordQueueOp({ action: 'add', songId: song.id, position: this.playlist.length - 1 });
        this.savePlaybackState();
        this.renderFullscreenQueue();
        window.showToast?.(t('Added "{title}" to queue', { title: song.title }), 'success');
        Logger.log('Added song to queue:', song.title);
    }

    /**
     * Add multiple songs to the end of the queue with a single update and toast.
     * @param {Array<Object>} songs - Songs to append
     */
    addManyToQueue(songs) {
        if (!Array.isArray(songs) || !songs.length || this._blockedWhileControlling()) return;
        let added = 0;
        for (const song of songs) {
            if (!song) continue;
            this.playlist.push(song);
            const idx = this.playlist.length - 1;
            if (this._shuffleRemaining) {
                this._shuffleRemaining.add(this._songKey(song, idx));
            }
            this._recordQueueOp({ action: 'add', songId: song.id, position: idx });
            added += 1;
        }
        if (!added) return;
        this.queueModified = true;
        this.savePlaybackState();
        this.renderFullscreenQueue();
        window.showToast?.(t('Added {count} songs to queue', { count: added }), 'success');
        Logger.log(`Added ${added} songs to queue`);
    }

    /**
     * Insert a song to play immediately after the current one.
     * @param {Object} song - The song object to insert
     */
    playNextInQueue(song) {
        if (!song || this._blockedWhileControlling()) return;
        const insertAt = this.currentIndex + 1;
        this.playlist.splice(insertAt, 0, song);
        // Newly queued songs join the current shuffle cycle too.
        if (this._shuffleRemaining) {
            this._shuffleRemaining.add(this._songKey(song, insertAt));
        }
        this.queueModified = true;
        this._recordQueueOp({ action: 'add', songId: song.id, position: insertAt });
        this.savePlaybackState();
        this.renderFullscreenQueue();
        window.showToast?.(t('"{title}" will play next', { title: song.title }), 'success');
        Logger.log('Inserted song to play next:', song.title);
    }

    /**
     * Clear all songs from the queue except the currently playing one.
     */
    clearQueue() {
        if (this._blockedWhileControlling()) return;
        if (this.currentIndex < 0 || !this.playlist.length) return;
        const current = this.playlist[this.currentIndex];
        this.playlist = [current];
        this.currentIndex = 0;
        this.queueModified = true;
        this.queueOperations = [];
        this.savePlaybackState();
        this.renderFullscreenQueue();
        window.showToast?.('Queue cleared', 'success');
        Logger.log('Queue cleared, kept current song');
    }

    /**
     * Restore playback state from the server (cross-device sync).
     * Fetches saved state and offers to resume.
     */
    async restoreFromServer() {
        try {
            const res = await usePlaybackService().getState();
            if (res.error || !res.value || !res.value.state) return null;
            return res.value.state;
        } catch (e) {
            Logger.warn('Failed to fetch server state:', e);
            return null;
        }
    }

    /**
     * Show the sleep timer popup menu anchored to a button.
     * @param {HTMLElement} anchorBtn
     */
    showSleepTimerMenu(anchorBtn) {
        // Remove any existing menu and its outside-click listener
        this._closeSleepTimerMenu?.();

        const menu = document.createElement('div');
        menu.id = 'sleep-timer-menu';
        menu.className = 'sleep-timer-menu';

        const presets = [5, 10, 15, 30, 45, 60];
        const activeRemaining = this.sleepTimer.isActive ? this.sleepTimer.remainingMs : 0;

        menu.innerHTML = `
            <div class="sleep-timer-header">${t('Sleep Timer')}</div>
            ${this.sleepTimer.isActive ? `
                <div class="sleep-timer-active">
                    ${t('{time} remaining', { time: `<span id="sleep-timer-countdown">${SleepTimer.format(activeRemaining)}</span>` })}
                    <button class="sleep-timer-cancel" id="sleep-timer-cancel">${t('Cancel')}</button>
                </div>
            ` : ''}
            <div class="sleep-timer-presets">
                ${presets.map(m => `<button class="sleep-timer-preset" data-minutes="${m}">${t('{count} min', { count: m })}</button>`).join('')}
            </div>
            <div class="sleep-timer-custom">
                <input type="number" id="sleep-timer-custom-input" min="1" max="180" placeholder="${t('Custom')}">
                <button class="sleep-timer-set" id="sleep-timer-custom-set">${t('Set')}</button>
            </div>
        `;

        document.body.appendChild(menu);

        // Position above the anchor button
        const rect = anchorBtn.getBoundingClientRect();
        menu.style.position = 'fixed';
        menu.style.bottom = `${window.innerHeight - rect.top + 8}px`;
        menu.style.right = `${window.innerWidth - rect.right}px`;
        menu.style.zIndex = '3000';

        let bindTimer = null;
        const outsideHandler = (e) => {
            if (!menu.contains(e.target) && e.target !== anchorBtn && !anchorBtn.contains(e.target)) {
                closeMenu();
            }
        };
        const closeMenu = () => {
            clearTimeout(bindTimer);
            document.removeEventListener('click', outsideHandler);
            menu.remove();
            if (this._closeSleepTimerMenu === closeMenu) this._closeSleepTimerMenu = null;
        };
        this._closeSleepTimerMenu = closeMenu;

        // Bind preset buttons
        menu.querySelectorAll('.sleep-timer-preset').forEach(btn => {
            btn.addEventListener('click', () => {
                this.startSleepTimer(parseInt(btn.dataset.minutes));
                closeMenu();
            });
        });

        // Custom input
        const customSet = menu.querySelector('#sleep-timer-custom-set');
        const customInput = menu.querySelector('#sleep-timer-custom-input');
        customSet?.addEventListener('click', () => {
            const val = parseInt(customInput.value);
            if (val && val > 0) {
                this.startSleepTimer(val);
                closeMenu();
            }
        });
        customInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') customSet.click();
        });

        // Cancel button
        menu.querySelector('#sleep-timer-cancel')?.addEventListener('click', () => {
            this.sleepTimer.cancel();
            this._updateSleepTimerBtn(false);
            closeMenu();
            window.showToast?.('Sleep timer cancelled', 'info');
        });

        // Close on outside click
        bindTimer = setTimeout(() => document.addEventListener('click', outsideHandler), 0);
    }

    /**
     * Start the sleep timer and wire up UI feedback.
     * @param {number} minutes
     */
    startSleepTimer(minutes) {
        this.sleepTimer.start(minutes);
        this._updateSleepTimerBtn(true);
        window.showToast?.(t('Sleep timer set for {count} min', { count: minutes }), 'success');

        this.sleepTimer.onTick = (remainingMs) => {
            const countdown = document.getElementById('sleep-timer-countdown');
            if (countdown) countdown.textContent = SleepTimer.format(remainingMs);
            this._updateSleepTimerBtn(true, remainingMs);
        };
        this.sleepTimer.onEnd = () => {
            this._updateSleepTimerBtn(false);
            window.showToast?.('Sleep timer ended — playback paused', 'info');
        };
    }

    /**
     * Update the sleep timer button visual state.
     * @param {boolean} active
     * @param {number} [remainingMs]
     */
    _updateSleepTimerBtn(active, remainingMs) {
        const btn = document.getElementById('sleep-timer-btn');
        if (!btn) return;
        if (active) {
            btn.classList.add('active');
            btn.title = remainingMs
                ? t('Sleep timer: {time}', { time: SleepTimer.format(remainingMs) })
                : t('Sleep timer active');
        } else {
            btn.classList.remove('active');
            btn.title = t('Sleep Timer');
        }
    }

    /* ========================================================================
       Playback Speed Control
       Popup menu with presets (0.5x–2x) and a fine-tune slider.
       Persists to localStorage so it survives page reloads.
       ======================================================================== */

    /** Speed presets shown as buttons in the menu. */
    static SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

    /**
     * Show the playback-speed popup anchored to the given button.
     * @param {HTMLElement} anchorBtn
     */
    showSpeedMenu(anchorBtn) {
        this._closeSpeedMenu?.();

        const current = this.audio.playbackRate || 1;
        const menu = document.createElement('div');
        menu.id = 'speed-menu';
        menu.className = 'speed-menu';

        menu.innerHTML = `
            <div class="speed-menu-header">${t('Playback Speed')}</div>
            <div class="speed-presets">
                ${AudioPlayer.SPEED_PRESETS.map(s => `
                    <button class="speed-preset${Math.abs(s - current) < 0.01 ? ' active' : ''}" data-speed="${s}">${s}x</button>
                `).join('')}
            </div>
            <div class="speed-slider-row">
                <span class="speed-slider-label">${t('Fine')}</span>
                <input type="range" class="speed-slider" id="speed-slider" min="0.25" max="3" step="0.05" value="${current}">
                <span class="speed-slider-value" id="speed-slider-value">${current.toFixed(2)}x</span>
            </div>
            <button class="speed-reset-btn" id="speed-reset-btn">${t('Reset to 1x')}</button>
        `;

        document.body.appendChild(menu);

        // Position above the anchor button
        const rect = anchorBtn.getBoundingClientRect();
        menu.style.position = 'fixed';
        menu.style.bottom = `${window.innerHeight - rect.top + 8}px`;
        menu.style.zIndex = '3000';
        // Center horizontally on the button, clamp to viewport
        const menuWidth = 220;
        let left = rect.left + rect.width / 2 - menuWidth / 2;
        left = Math.max(8, Math.min(left, window.innerWidth - menuWidth - 8));
        menu.style.left = `${left}px`;
        menu.style.width = `${menuWidth}px`;

        let bindTimer = null;
        const outsideHandler = (e) => {
            if (!menu.contains(e.target) && e.target !== anchorBtn && !anchorBtn.contains(e.target)) {
                closeMenu();
            }
        };
        const closeMenu = () => {
            clearTimeout(bindTimer);
            document.removeEventListener('click', outsideHandler);
            menu.remove();
            if (this._closeSpeedMenu === closeMenu) this._closeSpeedMenu = null;
        };
        this._closeSpeedMenu = closeMenu;

        // Preset buttons
        menu.querySelectorAll('.speed-preset').forEach(btn => {
            btn.addEventListener('click', () => {
                this.setPlaybackSpeed(parseFloat(btn.dataset.speed));
                closeMenu();
            });
        });

        // Fine-tune slider
        const slider = menu.querySelector('#speed-slider');
        const valueEl = menu.querySelector('#speed-slider-value');
        slider?.addEventListener('input', () => {
            const v = parseFloat(slider.value);
            valueEl.textContent = `${v.toFixed(2)}x`;
            this.setPlaybackSpeed(v);
            // Update active preset highlight
            menu.querySelectorAll('.speed-preset').forEach(b => {
                b.classList.toggle('active', Math.abs(parseFloat(b.dataset.speed) - v) < 0.01);
            });
        });

        // Reset button
        menu.querySelector('#speed-reset-btn')?.addEventListener('click', () => {
            this.setPlaybackSpeed(1);
            closeMenu();
        });

        // Close on outside click
        bindTimer = setTimeout(() => document.addEventListener('click', outsideHandler), 0);
    }

    /**
     * Set the audio playback rate and update all UI labels.
     * @param {number} rate  e.g. 0.5 – 3
     */
    setPlaybackSpeed(rate) {
        rate = Math.max(0.25, Math.min(3, rate));
        this.audio.playbackRate = rate;
        if (this._crossfading) this.crossfadeAudio.playbackRate = rate;
        localStorage.setItem('rainy_playback_speed', String(rate));

        const label = rate === 1 ? '1x' : `${parseFloat(rate.toFixed(2))}x`;
        if (this.speedLabel) this.speedLabel.textContent = label;

        // Highlight active state on button
        const active = Math.abs(rate - 1) > 0.01;
        if (this.speedBtn) this.speedBtn.classList.toggle('active', active);
    }

    /**
     * Restore saved playback speed (called on init / song load).
     */
    restorePlaybackSpeed() {
        const saved = localStorage.getItem('rainy_playback_speed');
        if (saved !== null) {
            const rate = parseFloat(saved);
            if (!isNaN(rate) && rate >= 0.25 && rate <= 3) {
                this.audio.playbackRate = rate;
                const label = rate === 1 ? '1x' : `${parseFloat(rate.toFixed(2))}x`;
                if (this.speedLabel) this.speedLabel.textContent = label;
                const active = Math.abs(rate - 1) > 0.01;
                if (this.speedBtn) this.speedBtn.classList.toggle('active', active);
            }
        }
    }

    /* =====================================================================
     *  EQUALIZER (Web Audio API — 10-band peaking filters)
     * ===================================================================== */

    /** Band centre frequencies (Hz) for the 10-band EQ. */
    static EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

    /** Named presets — each is an array of 10 gain values (dB, -12…+12). */
    static EQ_PRESETS = {
        Flat:      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        'Bass Boost': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
        'Treble Boost': [0, 0, 0, 0, 0, 1, 3, 5, 6, 7],
        Vocal:     [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
        Rock:      [5, 4, 3, 1, -1, -1, 1, 3, 4, 5],
        Pop:       [-1, 1, 3, 4, 3, 1, -1, -1, 1, 2],
        Jazz:      [4, 3, 1, 2, -1, -1, 0, 1, 3, 4],
        Electronic:[5, 4, 1, 0, -2, 1, 0, 2, 4, 5],
        Classical: [5, 4, 3, 2, -1, -1, 0, 2, 3, 4],
        Podcast:   [-3, -1, 0, 2, 4, 4, 3, 1, -1, -2],
    };

    /**
     * Lazily create the AudioContext + 10 peaking BiquadFilters and wire
     * them between the <audio> element and the destination.
     * Must be called from a user gesture (click) to satisfy autoplay policy.
     */
    _ensureEqGraph(audio = this.audio) {
        this._eqGraphs ||= new WeakMap();
        let eq = this._eqGraphs.get(audio);
        if (!eq) {
            const graph = getAudioGraph(audio);
            if (!graph) { window.showToast?.('Equalizer not supported in this browser', 'error'); return; }
            const filters = AudioPlayer.EQ_BANDS.map((freq, i) => {
                const f = graph.ctx.createBiquadFilter();
                f.type = 'peaking';
                f.frequency.value = freq;
                f.Q.value = 1.4;
                f.gain.value = this._eqEnabled ? this._eqGains[i] : 0;
                return f;
            });
            for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
            graph.setChain(filters[0], filters[filters.length - 1]);
            eq = { graph, filters };
            this._eqGraphs.set(audio, eq);
        }
        eq.graph.resume();
        if (audio === this.audio) {
            this._eqContext = eq.graph.ctx;
            this._eqSource = eq.graph.source;
            this._eqFilters = eq.filters;
            if (this._crossfading) this._ensureEqGraph(this.crossfadeAudio);
        }
    }

    _syncEqFilters() {
        for (const audio of [this.audio, this.crossfadeAudio]) {
            this._eqGraphs?.get(audio)?.filters.forEach((f, i) => {
                f.gain.value = this._eqEnabled ? this._eqGains[i] : 0;
            });
        }
    }

    /**
     * Apply a gain array (10 values in dB) to the EQ filters.
     * @param {number[]} gains
     * @param {string} [presetName]  if provided, stored so the UI can highlight it
     */
    applyEqGains(gains, presetName = null) {
        this._eqGains = gains.slice(0, 10);
        this._syncEqFilters();
        if (presetName) this._eqPreset = presetName;
        this._saveEqState();
    }

    /** Toggle the EQ on/off. Off bypasses the filters but keeps the saved bands. */
    toggleEqEnabled() {
        this._eqEnabled = !this._eqEnabled;
        this._syncEqFilters();
        this._updateEqButtonState();
        this._saveEqState();
    }

    _updateEqButtonState() {
        const active = this._eqEnabled && this._eqGains.some(g => Math.abs(g) > 0.1);
        if (this.eqBtn) this.eqBtn.classList.toggle('active', active);
    }

    _saveEqState() {
        localStorage.setItem('rainy_eq_gains', JSON.stringify(this._eqGains));
        localStorage.setItem('rainy_eq_enabled', this._eqEnabled ? '1' : '0');
        if (this._eqPreset) localStorage.setItem('rainy_eq_preset', this._eqPreset);
    }

    _loadEqState() {
        try {
            const g = JSON.parse(localStorage.getItem('rainy_eq_gains'));
            if (Array.isArray(g) && g.length === 10) this._eqGains = g;
        } catch { /* ignore */ }
        this._eqEnabled = localStorage.getItem('rainy_eq_enabled') === '1';
        this._eqPreset = localStorage.getItem('rainy_eq_preset') || 'Flat';
    }

    /** Restore EQ state on init (called from init()). */
    restoreEq() {
        this._loadEqState();
        this._updateEqButtonState();
    }

    /**
     * Show the equalizer popup anchored to the given button.
     * @param {HTMLElement} anchorBtn
     */
    showEqMenu(anchorBtn) {
        this._closeEqMenu?.();

        // Ensure graph exists (user gesture)
        this._ensureEqGraph();
        if (!this._eqContext) return;
        if (this._eqContext.state === 'suspended') this._eqContext.resume();

        // If EQ was off, turn it on when opening the menu
        if (!this._eqEnabled) {
            this._eqEnabled = true;
            this._updateEqButtonState();
            this._saveEqState();
        }

        const bands = AudioPlayer.EQ_BANDS;
        const presets = Object.keys(AudioPlayer.EQ_PRESETS);

        const menu = document.createElement('div');
        menu.id = 'eq-menu';
        menu.className = 'eq-menu';

        menu.innerHTML = `
            <div class="eq-menu-header">
                <span>${t('Equalizer')}</span>
                <button class="eq-power-btn${this._eqEnabled ? ' on' : ''}" id="eq-power-btn" title="${t('Toggle EQ')}">⏻</button>
            </div>
            <div class="eq-presets">
                ${presets.map(name => `
                    <button class="eq-preset${(this._eqPreset || 'Flat') === name ? ' active' : ''}" data-preset="${name}">${t(name)}</button>
                `).join('')}
            </div>
            <div class="eq-bands">
                ${bands.map((freq, i) => `
                    <div class="eq-band">
                        <span class="eq-band-val" id="eq-val-${i}">${this._eqGains[i] > 0 ? '+' : ''}${this._eqGains[i]}</span>
                        <input type="range" class="eq-slider" id="eq-slider-${i}"
                               min="-12" max="12" step="1" value="${this._eqGains[i]}"
                               orient="vertical" data-index="${i}">
                        <span class="eq-band-freq">${freq >= 1000 ? (freq / 1000) + 'k' : freq}</span>
                    </div>
                `).join('')}
            </div>
            <button class="eq-reset-btn" id="eq-reset-btn">${t('Reset to Flat')}</button>
        `;

        document.body.appendChild(menu);

        // Position above the anchor button
        const rect = anchorBtn.getBoundingClientRect();
        menu.style.position = 'fixed';
        menu.style.bottom = `${window.innerHeight - rect.top + 8}px`;
        menu.style.zIndex = '3000';
        const menuWidth = 340;
        let left = rect.left + rect.width / 2 - menuWidth / 2;
        left = Math.max(8, Math.min(left, window.innerWidth - menuWidth - 8));
        menu.style.left = `${left}px`;
        menu.style.width = `${menuWidth}px`;

        // Preset buttons
        menu.querySelectorAll('.eq-preset').forEach(btn => {
            btn.addEventListener('click', () => {
                const name = btn.dataset.preset;
                const gains = AudioPlayer.EQ_PRESETS[name];
                if (!gains) return;
                this.applyEqGains(gains, name);
                // Update sliders
                gains.forEach((g, i) => {
                    const sl = menu.querySelector(`#eq-slider-${i}`);
                    const vl = menu.querySelector(`#eq-val-${i}`);
                    if (sl) sl.value = g;
                    if (vl) vl.textContent = `${g > 0 ? '+' : ''}${g}`;
                });
                menu.querySelectorAll('.eq-preset').forEach(b => b.classList.toggle('active', b === btn));
            });
        });

        // Individual band sliders
        menu.querySelectorAll('.eq-slider').forEach(slider => {
            slider.addEventListener('input', () => {
                const idx = parseInt(slider.dataset.index);
                const val = parseInt(slider.value);
                this._eqGains[idx] = val;
                this._syncEqFilters();
                const vl = menu.querySelector(`#eq-val-${idx}`);
                if (vl) vl.textContent = `${val > 0 ? '+' : ''}${val}`;
                // Deselect preset (custom)
                this._eqPreset = 'Custom';
                menu.querySelectorAll('.eq-preset').forEach(b => b.classList.remove('active'));
                this._saveEqState();
                this._updateEqButtonState();
            });
        });

        // Power toggle
        menu.querySelector('#eq-power-btn')?.addEventListener('click', () => {
            this.toggleEqEnabled();
            const btn = menu.querySelector('#eq-power-btn');
            if (btn) btn.classList.toggle('on', this._eqEnabled);
            // Update sliders to reflect state
            this._eqGains.forEach((g, i) => {
                const sl = menu.querySelector(`#eq-slider-${i}`);
                const vl = menu.querySelector(`#eq-val-${i}`);
                if (sl) sl.value = g;
                if (vl) vl.textContent = `${g > 0 ? '+' : ''}${g}`;
            });
        });

        // Reset button
        menu.querySelector('#eq-reset-btn')?.addEventListener('click', () => {
            this.applyEqGains([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'Flat');
            menu.querySelectorAll('.eq-slider').forEach((sl, i) => { sl.value = 0; });
            menu.querySelectorAll('.eq-band-val').forEach(vl => { vl.textContent = '0'; });
            menu.querySelectorAll('.eq-preset').forEach(b => b.classList.toggle('active', b.dataset.preset === 'Flat'));
        });

        // Close on outside click
        let bindTimer = null;
        const outsideHandler = (e) => {
            if (!menu.contains(e.target) && e.target !== anchorBtn && !anchorBtn.contains(e.target)) {
                closeMenu();
            }
        };
        const closeMenu = () => {
            clearTimeout(bindTimer);
            document.removeEventListener('click', outsideHandler);
            menu.remove();
            if (this._closeEqMenu === closeMenu) this._closeEqMenu = null;
        };
        this._closeEqMenu = closeMenu;
        bindTimer = setTimeout(() => document.addEventListener('click', outsideHandler), 0);
    }

    /* ========================================================================
       Crossfade — smooth volume-fade transition between songs.
       Uses a secondary <audio> element to overlap the tail of the current
       track with the head of the next. Toggle + adjustable duration (1-12 s).
       ======================================================================== */

    /** Restore crossfade settings from localStorage (called from init). */
    restoreCrossfade() {
        this._crossfadeEnabled = localStorage.getItem('rainy_crossfade_enabled') === '1';
        const d = parseInt(localStorage.getItem('rainy_crossfade_duration'));
        if (d >= 1 && d <= 12) this._crossfadeDuration = d;
        this._updateCrossfadeButtonState();
    }

    _saveCrossfadeState() {
        localStorage.setItem('rainy_crossfade_enabled', this._crossfadeEnabled ? '1' : '0');
        localStorage.setItem('rainy_crossfade_duration', String(this._crossfadeDuration));
    }

    _updateCrossfadeButtonState() {
        if (this.crossfadeBtn) this.crossfadeBtn.classList.toggle('active', this._crossfadeEnabled);
    }

    toggleCrossfadeEnabled() {
        this._crossfadeEnabled = !this._crossfadeEnabled;
        if (!this._crossfadeEnabled) this._cancelCrossfade();
        this._updateCrossfadeButtonState();
        this._saveCrossfadeState();
        window.showToast?.(
            this._crossfadeEnabled
                ? t('Crossfade on ({seconds}s)', { seconds: this._crossfadeDuration })
                : t('Crossfade off'),
            'info'
        );
    }

    setCrossfadeDuration(seconds) {
        this._crossfadeDuration = Math.max(1, Math.min(12, Math.round(seconds)));
        this._saveCrossfadeState();
    }

    /**
     * Called from handleTimeUpdate — triggers crossfade when the current
     * song is within the fade window of its end.
     */
    _checkCrossfade() {
        if (!this._crossfadeEnabled || this._crossfading || this._crossfadeTriggered) return;
        if (!this.crossfadeAudio || this.isControllerMode || this.audio.paused || this.audio.ended) return;
        if (this.abPointA != null && this.abPointB != null) return;
        const rate = this.audio.playbackRate || 1;
        if (!Number.isFinite(this.audio.duration) || this.audio.duration < this._crossfadeDuration * rate + 2) return;
        if (this.repeatMode === 'one') return;
        // Don't trigger while the user is manually seeking — they chose a
        // position on purpose, and starting a crossfade mid-seek causes
        // AbortError races in _completeCrossfade.
        if (this.audio.seeking) return;

        const remaining = (this.audio.duration - this.audio.currentTime) / rate;
        if (remaining <= this._crossfadeDuration && remaining > 0.3) {
            // Determine next index
            let nextIndex = this.currentIndex + 1;
            if (this.isShuffle) {
                if (!this._tempoMapLoaded) {
                    this._ensureTempoMap();
                    return;
                }
                nextIndex = this._pickShuffleIndex();
            }
            if (nextIndex < 0) return; // shuffle cycle exhausted — stop here
            if (nextIndex >= this.playlist.length) {
                if (this.repeatMode === 'all') nextIndex = 0;
                else return; // end of playlist — let it stop naturally
            }
            if (nextIndex === this.currentIndex) return;
            this._startCrossfade(nextIndex);
        }
    }

    /**
     * Begin the overlapping crossfade to the song at nextIndex.
     */
    _startCrossfade(nextIndex) {
        if (this._crossfading || !this.crossfadeAudio) return;
        const nextSong = this.playlist[nextIndex];
        if (!nextSong) return;
        const outgoing = this.audio;
        const cf = this.crossfadeAudio;
        const session = this._crossfadeSession = {
            nextIndex, nextSong, volume: outgoing.volume, started: false,
            startPosition: outgoing.currentTime, span: 1, progress: 0,
            lightshowSwapped: false,
        };
        if (this._isLightShowRunning() && nextSong.id != null && !nextSong.videoId && !nextSong.transient) {
            this.lightShow.prefetchScript?.(nextSong.id);
        }
        this._crossfading = true;
        this._crossfadeTriggered = true;
        if (this._eqContext || this._eqEnabled) this._ensureEqGraph(cf);
        cf.volume = 0;
        cf.muted = outgoing.muted;
        cf.playbackRate = outgoing.playbackRate || 1;
        cf.src = this._streamUrl(nextSong);
        peekAudioGraph(cf)?.resume();
        cf.play().then(() => {
            if (this._crossfadeSession !== session) return;
            if (outgoing.paused && !outgoing.ended) { this._cancelCrossfade(); return; }
            session.started = true;
            session.startPosition = outgoing.currentTime;
            // Loading can consume part of the tail. Fade over what remains,
            // not a new full window that outlives the outgoing track.
            session.span = Math.max(0.01, outgoing.duration - outgoing.currentTime);
            // Unlike rAF, a timer still runs in background tabs. Progress comes
            // from the media clock so throttling/rate changes don't freeze it.
            this._crossfadeTimer = setInterval(() => this._advanceCrossfade(session), 25);
            this._advanceCrossfade(session);
        }).catch(() => {
            if (this._crossfadeSession === session) this._cancelCrossfade();
        });
    }

    _advanceCrossfade(session = this._crossfadeSession) {
        if (!session || this._crossfadeSession !== session || !session.started) return;
        if (this.crossfadeAudio.paused || this.crossfadeAudio.ended) {
            this._cancelCrossfade();
            return;
        }
        session.progress = Math.max(0, Math.min(1,
            (this.audio.currentTime - session.startPosition) / session.span));
        this.audio.volume = session.volume * Math.cos(session.progress * Math.PI / 2);
        this.crossfadeAudio.volume = session.volume * Math.sin(session.progress * Math.PI / 2);
        if (session.progress >= 0.5 && !session.lightshowSwapped && this.lightShow) {
            session.lightshowSwapped = true;
            this.lightShow.setAudioElement(this.crossfadeAudio);
            this.lightShow.setTrack(this._lightShowTrack(session.nextSong));
            if (this._isLightShowRunning() && session.nextSong.id != null && !session.nextSong.videoId && !session.nextSong.transient) {
                this.lightShow.loadScript(session.nextSong.id);
            } else if (session.nextSong.id == null || session.nextSong.videoId || session.nextSong.transient) {
                this.lightShow.clearScript();
            }
        }
        if (session.progress >= 1 || this.audio.ended) {
            this._completeCrossfade(session.nextIndex, session.nextSong);
        }
    }

    /** Promote the already-playing decoder: never reload or seek the next song. */
    _completeCrossfade(nextIndex, nextSong) {
        if (!this._crossfading) return;
        if (this._crossfadeTimer) { clearInterval(this._crossfadeTimer); this._crossfadeTimer = null; }
        const outgoing = this.audio;
        const incoming = this.crossfadeAudio;
        this._flushListenTracking();

        // Change roles BEFORE retiring the old element. Its queued pause/ended/
        // load events must not change the new song's UI or advance the queue.
        this.audio = incoming;
        this.crossfadeAudio = outgoing;
        if (this._eqContext || this._eqEnabled) this._ensureEqGraph(incoming);
        outgoing.id = 'crossfade-audio';
        incoming.id = 'audio-player';
        this._crossfading = false;
        this._crossfadeTriggered = false;
        incoming.volume = this._crossfadeSession.volume;
        this._crossfadeSession = null;
        this.lightShow?.setAudioElement(incoming);
        outgoing.pause();
        outgoing.removeAttribute('src');
        outgoing.load();
        peekAudioGraph(outgoing)?.suspend();

        this.currentIndex = nextIndex;
        if (this.isShuffle) this._markShufflePlayed(nextIndex);
        this.clearAbRepeat();
        this.updateNowPlaying(nextSong);
        this._maybeExtendMix();
        this.handleMetadataLoaded();
        this.handleCanPlay();
        this.handlePlay();
        this.savePlaybackState();
        if (this.lyricsActive && !nextSong.videoId) this.loadLyrics(nextSong.id);
    }

    /** Cancel an in-progress crossfade (e.g. user skipped manually). */
    _cancelCrossfade() {
        const session = this._crossfadeSession;
        this._crossfadeSession = null;
        this._crossfading = false;
        if (this._crossfadeTimer) { clearInterval(this._crossfadeTimer); this._crossfadeTimer = null; }
        if (!session) return;
        this.crossfadeAudio.pause();
        this.crossfadeAudio.removeAttribute('src');
        this.crossfadeAudio.load();
        peekAudioGraph(this.crossfadeAudio)?.suspend();
        this.audio.volume = session.volume;
        if (session.lightshowSwapped && this.lightShow) {
            this.lightShow.setAudioElement(this.audio);
            if (this.currentSong) {
                this.lightShow.setTrack(this._lightShowTrack(this.currentSong));
                if (this._isLightShowRunning() && this.currentSong.id != null && !this.currentSong.videoId && !this.currentSong.transient) {
                    this.lightShow.loadScript(this.currentSong.id);
                } else if (this.currentSong.id == null || this.currentSong.videoId || this.currentSong.transient) {
                    this.lightShow.clearScript();
                }
            }
        }
        // Keep the attempted flag for this song. Pausing, seeking or a failed
        // incoming stream must not start the same intro again on every tick.
    }

    /**
     * Show the crossfade settings popup anchored to the given button.
     * @param {HTMLElement} anchorBtn
     */
    showCrossfadeMenu(anchorBtn) {
        this._closeCrossfadeMenu?.();

        const menu = document.createElement('div');
        menu.id = 'crossfade-menu';
        menu.className = 'crossfade-menu';

        menu.innerHTML = `
            <div class="crossfade-menu-header">
                <span>${t('Crossfade')}</span>
                <button class="crossfade-power-btn${this._crossfadeEnabled ? ' on' : ''}" id="cf-power-btn" title="${t('Toggle Crossfade')}">⏻</button>
            </div>
            <p class="crossfade-desc">${t('Smoothly blend the end of one song into the start of the next.')}</p>
            <div class="crossfade-slider-row">
                <span class="crossfade-slider-label">${t('Duration')}</span>
                <input type="range" class="crossfade-slider" id="cf-duration-slider"
                       min="1" max="12" step="1" value="${this._crossfadeDuration}">
                <span class="crossfade-slider-value" id="cf-duration-value">${this._crossfadeDuration}s</span>
            </div>
            <div class="crossfade-presets">
                ${[2, 4, 6, 8, 10].map(d => `
                    <button class="crossfade-preset${this._crossfadeDuration === d ? ' active' : ''}" data-dur="${d}">${d}s</button>
                `).join('')}
            </div>
        `;

        document.body.appendChild(menu);

        // Position above the anchor button
        const rect = anchorBtn.getBoundingClientRect();
        menu.style.position = 'fixed';
        menu.style.bottom = `${window.innerHeight - rect.top + 8}px`;
        menu.style.zIndex = '3000';
        const menuWidth = 260;
        let left = rect.left + rect.width / 2 - menuWidth / 2;
        left = Math.max(8, Math.min(left, window.innerWidth - menuWidth - 8));
        menu.style.left = `${left}px`;
        menu.style.width = `${menuWidth}px`;

        // Power toggle
        menu.querySelector('#cf-power-btn')?.addEventListener('click', () => {
            this.toggleCrossfadeEnabled();
            const btn = menu.querySelector('#cf-power-btn');
            if (btn) btn.classList.toggle('on', this._crossfadeEnabled);
        });

        // Duration slider
        const slider = menu.querySelector('#cf-duration-slider');
        const valueEl = menu.querySelector('#cf-duration-value');
        slider?.addEventListener('input', () => {
            const v = parseInt(slider.value);
            this.setCrossfadeDuration(v);
            valueEl.textContent = `${v}s`;
            menu.querySelectorAll('.crossfade-preset').forEach(b => {
                b.classList.toggle('active', parseInt(b.dataset.dur) === v);
            });
        });

        // Preset buttons
        menu.querySelectorAll('.crossfade-preset').forEach(btn => {
            btn.addEventListener('click', () => {
                const d = parseInt(btn.dataset.dur);
                this.setCrossfadeDuration(d);
                slider.value = d;
                valueEl.textContent = `${d}s`;
                menu.querySelectorAll('.crossfade-preset').forEach(b => b.classList.toggle('active', b === btn));
            });
        });

        // Close on outside click
        let bindTimer = null;
        const outsideHandler = (e) => {
            if (!menu.contains(e.target) && e.target !== anchorBtn && !anchorBtn.contains(e.target)) {
                closeMenu();
            }
        };
        const closeMenu = () => {
            clearTimeout(bindTimer);
            document.removeEventListener('click', outsideHandler);
            menu.remove();
            if (this._closeCrossfadeMenu === closeMenu) this._closeCrossfadeMenu = null;
        };
        this._closeCrossfadeMenu = closeMenu;
        bindTimer = setTimeout(() => document.addEventListener('click', outsideHandler), 0);
    }

    /* ========================================================================
       Rainy Connect — Spotify-Connect-style cross-device control.

       This player registers itself as a Connect device (heartbeat every 2s),
       polls the server for remote-control commands (every 1s) and applies
       them to local playback. Other devices (phones, other browsers) show up
       in the Connect modal and can be remote-controlled from here.
       ======================================================================== */

    /**
     * Register this player as a Connect device and start the
     * heartbeat + command-poll loops.
     */
    _initConnect() {
        this._connectDeviceId = this._loadConnectDeviceId();
        this._connectDeviceName = this._deriveConnectDeviceName();
        // Id of the last remote command applied here, echoed in the heartbeat
        // so the sender knows our state already reflects it.
        this._connectLastCmdId = 0;
        // Signature of the queue window the server confirmed it stored.
        this._connectQueueSig = null;
        this._connectNeedQueue = true;
        // Commands applied but not yet reported to the server as such.
        this._connectCmdAck = 0;
        this._connectCmdAcked = 0;
        // Command stream (server-sent events); polling covers for it while
        // it is down.
        this._connectStream = null;
        this._connectStreamOpen = false;
        this._connectStreamRetryAt = 0;

        // A duplicated tab starts with a copy of this tab's sessionStorage,
        // device id included — ask the other tabs before using it.
        try {
            this._connectChannel = new BroadcastChannel('rainy-connect');
            this._connectChannel.onmessage = (e) => this._onConnectChannelMessage(e.data);
            this._connectChannel.postMessage({ type: 'hello', id: this._connectDeviceId });
        } catch (e) { /* no BroadcastChannel: the id stays as it is */ }

        // Announce ourselves (once the id check above had a moment to be
        // answered), then every 2 seconds
        this._connectStartTimer = setTimeout(() => this._connectHeartbeat(), 300);
        this._connectHeartbeatTimer = setInterval(() => this._connectHeartbeat(), 2000);

        // Commands arrive over the stream; while it is down, poll every second
        this._connectPollTimer = setInterval(() => this._connectPollCommands(), 1000);

        // Deregister when the page goes away so we disappear from other
        // devices' pickers immediately instead of waiting for the server
        // timeout. (pagehide also fires where beforeunload does not, e.g. on
        // mobile browsers; a page restored from the back/forward cache simply
        // heartbeats again.)
        window.addEventListener('pagehide', () => this._connectDeregister());

        // Reflect remote activity on the player-bar button (pulsing dot)
        window.addEventListener('rainy-connect:remote-active', (e) => {
            const btn = document.getElementById('connect-btn');
            if (btn) btn.classList.toggle('remote-active', !!e.detail?.active);
        });
    }

    /**
     * This tab's device id: an id for the browser (localStorage) plus one for
     * the tab (sessionStorage, so it survives a reload). Sharing one id
     * between tabs made them overwrite each other's state and steal each
     * other's commands.
     * @param {boolean} [freshTab] - ignore the stored tab id and make a new one
     * @returns {string}
     */
    _loadConnectDeviceId(freshTab = false) {
        let base;
        let tab;
        try {
            base = localStorage.getItem('rainy-connect-device-id');
            if (!base) {
                base = this._generateConnectDeviceId();
                localStorage.setItem('rainy-connect-device-id', base);
            }
        } catch (e) {
            // localStorage unavailable (private mode etc.)
            base = this._generateConnectDeviceId();
        }
        try {
            tab = freshTab ? null : sessionStorage.getItem('rainy-connect-tab-id');
            if (!tab) {
                tab = this._generateConnectDeviceId().slice(0, 6);
                sessionStorage.setItem('rainy-connect-tab-id', tab);
            }
        } catch (e) {
            tab = this._generateConnectDeviceId().slice(0, 6);
        }
        return `${base}-${tab}`;
    }

    /** Settle who keeps a device id when two tabs turn out to share it. */
    _onConnectChannelMessage(message) {
        if (!message || message.id !== this._connectDeviceId) return;
        if (message.type === 'hello') {
            // A tab is starting up with our id: it is the newcomer.
            this._connectChannel.postMessage({ type: 'taken', id: message.id });
        } else if (message.type === 'taken') {
            this._connectDeviceId = this._loadConnectDeviceId(true);
            this._connectNeedQueue = true;
        }
    }

    /** @returns {string} a random 16-char hex id */
    _generateConnectDeviceId() {
        try {
            if (window.crypto && crypto.randomUUID) {
                return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
            }
        } catch (e) { /* fall through */ }
        let id = '';
        for (let i = 0; i < 16; i++) id += Math.floor(Math.random() * 16).toString(16);
        return id;
    }

    /** @returns {string} e.g. "Chrome on macOS" */
    _deriveConnectDeviceName() {
        const ua = navigator.userAgent;
        let browser = 'Web Player';
        if (/Edg\//.test(ua)) browser = 'Edge';
        else if (/OPR\//.test(ua)) browser = 'Opera';
        else if (/Chrome\//.test(ua)) browser = 'Chrome';
        else if (/Firefox\//.test(ua)) browser = 'Firefox';
        else if (/Safari\//.test(ua)) browser = 'Safari';

        let platform = '';
        if (/Windows/.test(ua)) platform = 'Windows';
        else if (/Mac OS X/.test(ua)) platform = 'macOS';
        else if (/Android/.test(ua)) platform = 'Android';
        else if (/iPhone|iPad|iPod/.test(ua)) platform = 'iOS';
        else if (/Linux/.test(ua)) platform = 'Linux';

        return platform ? `${browser} on ${platform}` : browser;
    }

    /** The fields of a song other devices need to list and play it. */
    _connectSongSummary(song) {
        return {
            id: song?.id ?? null,
            title: song?.title ?? null,
            artist: song?.artist ?? null,
            album: song?.album ?? null,
            duration: song?.duration ?? 0,
            cover_path: song?.cover_path ?? null,
        };
    }

    /** Short, stable label for a string (FNV-1a) — not for security. */
    _connectHash(text) {
        let hash = 0x811c9dc5;
        for (let i = 0; i < text.length; i++) {
            hash ^= text.charCodeAt(i);
            hash = Math.imul(hash, 0x01000193);
        }
        return (hash >>> 0).toString(16);
    }

    /**
     * POST the current playback snapshot to the Connect hub.
     * Only heartbeats while there's a song loaded or playback is active,
     * so an idle tab doesn't clutter other devices' pickers.
     */
    _connectHeartbeat() {
        if (!this._connectDeviceId || !window.app?.user) return;
        // While in controller mode this tab is a remote, not a player
        if (this._controllerTarget) return;
        if (!this.currentSong && !this.isPlaying) return;
        // One beat in flight at a time: without this a slow beat stacks up and
        // every later beat re-uploads the same multi-KB payload, which is what
        // buried the Connect table in duplicate row updates.
        if (this._connectBeatBusy) {
            this._connectBeatAgain = true;
            return;
        }
        // This tab is a device now: keep its command stream open.
        this._connectEnsureStream();

        const song = this.currentSong;

        // Remotes get a window of the queue around the current track, so they
        // can display it and tap-to-play any of it without the payload
        // growing with the library.
        const playlist = this.playlist || [];
        const index = Math.max(0, this.currentIndex);
        const start = connectWindowStart(playlist.length, index);
        const queue = playlist.slice(start, start + CONNECT_MAX_QUEUE);

        // Upload the queue only when it actually changed — it is by far the
        // heaviest part of the beat — or when the server says it lost it.
        const queueSig = `${start}:${playlist.length}:${this._connectHash(queue.map(s => s?.id).join(','))}`;
        const sendQueue = this._connectNeedQueue || queueSig !== this._connectQueueSig;

        const payload = {
            device_id: this._connectDeviceId,
            device_name: this._connectDeviceName,
            device_type: 'web',
            song_id: song?.id ?? null,
            song_title: song?.title ?? null,
            song_artist: song?.artist ?? null,
            song_album: song?.album ?? null,
            cover_path: song?.cover_path ?? null,
            // To the millisecond: whole seconds left the other device's bar
            // up to a second behind.
            position: this.audio ? Math.round((this.audio.currentTime || 0) * 1000) / 1000 : 0,
            duration: (this.audio && Number.isFinite(this.audio.duration) && this.audio.duration > 0)
                ? Math.round(this.audio.duration * 1000) / 1000 : (song?.duration || 0),
            is_playing: this.isPlaying,
            is_buffering: !!this.isBuffering,
            volume: Math.round(this.getVolume() * 100),
            is_shuffled: this.isShuffle,
            repeat_mode: this.repeatMode || 'none',
            queue_index: index,
            queue_sig: queueSig,
            last_cmd_id: this._connectLastCmdId
        };
        if (sendQueue) {
            payload.queue = queue.map(s => this._connectSongSummary(s));
            payload.queue_offset = start;
            payload.queue_total = playlist.length;
        }
        // Tell the server which commands it can drop (the stream keeps them
        // until then).
        const ack = this._connectCmdAck;
        if (ack > this._connectCmdAcked) payload.cmd_ack = ack;

        this._connectBeatBusy = true;
        useConnectService().heartbeat(payload).then((result) => {
            // Not delivered: the next beat retries, queue and ack included.
            if (!result || result.error) return;
            if (ack > this._connectCmdAcked) this._connectCmdAcked = ack;
            if (sendQueue) this._connectQueueSig = queueSig;
            this._connectNeedQueue = !!result.value?.need_queue;
        }).catch(() => { /* network blips are fine — next beat retries */ })
          .finally(() => {
              this._connectBeatBusy = false;
              // A beat was asked for while this one was in flight (state
              // changed since it was built): send the fresh one now.
              if (this._connectBeatAgain) {
                  this._connectBeatAgain = false;
                  this._connectHeartbeat();
              }
          });
    }

    /**
     * Open the command stream if it isn't. The server pushes commands over
     * it as they are sent, and counts the open connection as presence —
     * neither depends on this page's timers, which a background tab only
     * gets once a minute.
     */
    _connectEnsureStream() {
        if (typeof EventSource === 'undefined' || !this._connectDeviceId) return;
        const current = this._connectStream;
        if (current && current.readyState !== EventSource.CLOSED
            && this._connectStreamDeviceId === this._connectDeviceId) return;
        if (Date.now() < this._connectStreamRetryAt) return;
        this._connectCloseStream();

        const source = new EventSource(
            useConnectService().streamUrl(this._connectDeviceId, this._connectLastCmdId));
        this._connectStream = source;
        this._connectStreamDeviceId = this._connectDeviceId;
        source.onopen = () => { this._connectStreamOpen = true; };
        source.onerror = () => {
            // Polling takes over until the stream is back. The browser
            // reconnects by itself, except after a refusal (signed out, too
            // many streams, an older server without the endpoint): then try
            // again in a minute.
            this._connectStreamOpen = false;
            if (source.readyState === EventSource.CLOSED && this._connectStream === source) {
                this._connectStream = null;
                this._connectStreamRetryAt = Date.now() + 60000;
            }
        };
        source.addEventListener('command', (e) => {
            let cmd = null;
            try { cmd = JSON.parse(e.data); } catch (_) { /* not ours to fix */ }
            if (cmd) this._connectReceive([cmd]);
        });
    }

    _connectCloseStream() {
        this._connectStream?.close();
        this._connectStream = null;
        this._connectStreamOpen = false;
    }

    /** Fallback while the stream is down: fetch queued remote commands. */
    async _connectPollCommands() {
        if (!this._connectDeviceId || this._connectPollBusy || !window.app?.user) return;
        if (this._connectStreamOpen) return;
        this._connectPollBusy = true;
        try {
            const result = await useConnectService().pollCommands(this._connectDeviceId);
            const commands = result?.value?.commands;
            if (Array.isArray(commands) && commands.length > 0) await this._connectReceive(commands);
        } catch (e) {
            // silent — polling retries every second
        } finally {
            this._connectPollBusy = false;
        }
    }

    /**
     * Apply commands from the stream or a poll, in order and one batch at a
     * time, then report the result.
     * @param {Array<{ id?: number, command: string, args?: Object }>} commands
     */
    _connectReceive(commands) {
        this._connectApplying = (this._connectApplying || Promise.resolve()).then(async () => {
            let applied = false;
            for (const cmd of commands) {
                const id = Number(cmd?.id) || 0;
                // Seen already: the stream re-sends what was not
                // acknowledged yet, and a poll can overlap it.
                if (id && id <= this._connectLastCmdId) continue;
                try {
                    await this._connectApplyCommand(cmd);
                } catch (e) {
                    Logger.warn('Connect command failed:', cmd, e);
                }
                if (id > this._connectLastCmdId) this._connectLastCmdId = id;
                applied = true;
            }
            if (!applied) return;
            this._connectCmdAck = this._connectLastCmdId;
            // Reflect the new state to remotes without waiting for the next
            // beat. The short delay lets the <audio> element catch up
            // (play() only flips isPlaying on its 'play' event) — except in
            // a hidden tab, where a timer could take a minute to fire.
            clearTimeout(this._connectAckTimer);
            if (document.hidden) this._connectHeartbeat();
            else this._connectAckTimer = setTimeout(() => this._connectHeartbeat(), 250);
        });
        return this._connectApplying;
    }

    /**
     * Apply a single remote-control command to local playback.
     * @param {{ command: string, args?: Object }} cmd
     */
    async _connectApplyCommand(cmd) {
        if (!cmd || !cmd.command) return;
        const args = cmd.args || {};

        // Being steered makes this tab the player. Leaving controller mode
        // first also keeps the transport methods below from forwarding the
        // command on to the device this tab was controlling (two devices
        // controlling each other would bounce it back and forth forever).
        if (this.isControllerMode) this._stopControllerMode({ quiet: true });

        // Give visible feedback that a remote is steering this player
        this._connectFlashButton();

        switch (cmd.command) {
            case 'play':
                if (!this.isPlaying) this.togglePlayPause();
                break;
            case 'pause':
                if (this.isPlaying) this.togglePlayPause();
                break;
            case 'play_pause':
                this.togglePlayPause();
                break;
            case 'next':
                this.playNext();
                break;
            case 'previous':
                this.playPrevious();
                break;
            case 'seek': {
                const position = Number(args.position);
                if (!isNaN(position) && this.audio) {
                    this.audio.currentTime = Math.max(0, position);
                }
                break;
            }
            case 'volume': {
                const volume = Number(args.volume);
                if (!isNaN(volume) && this.audio) {
                    this.setVolume(Math.max(0, Math.min(100, volume)) / 100);
                }
                break;
            }
            case 'shuffle': {
                const enabled = !!args.enabled;
                if (this.isShuffle !== enabled) this.toggleShuffle();
                break;
            }
            case 'repeat':
                if (args.mode != null) this.setRepeatMode(normalizeRepeat(String(args.mode)));
                break;
            case 'play_song':
                if (args.song_id != null) {
                    await this._connectPlaySongById(args.song_id, 0, args.index);
                }
                break;
            case 'transfer':
            case 'play_queue':
                // Remote sets our entire queue and starts at index (and, for a
                // hand-off, at a position). Two formats:
                //   args.queue    — full song objects (preferred, no resolution needed)
                //   args.song_ids — legacy ID-only format (resolved against library)
                if (Array.isArray(args.queue) && args.queue.length > 0) {
                    this._connectPlayQueueObjects(args.queue, Number(args.index) || 0, Number(args.position) || 0);
                } else if (Array.isArray(args.song_ids)) {
                    await this._connectPlayQueue(args.song_ids, Number(args.index) || 0);
                } else if (cmd.command === 'transfer') {
                    // What older clients send after pulling playback over to
                    // themselves: it means "stop", not "play this".
                    if (this.isPlaying) this.togglePlayPause();
                }
                break;
            default:
                Logger.warn('Unknown Connect command:', cmd.command);
        }
    }

    /**
     * Set the local queue from a list of song IDs (sent by a remote) and start
     * playing at [startIndex]. Resolves IDs against the loaded library, falling
     * back to a full server fetch.
     * @param {Array<number|string>} songIds
     * @param {number} startIndex
     */
    async _connectPlayQueue(songIds, startIndex = 0) {
        if (!Array.isArray(songIds) || songIds.length === 0) return;

        /** @type {import('./app.js').RainyApp | undefined} */
        const app = window.app;
        let library = app?.songs || [];
        if (!library.length) {
            const result = await useMusicService().library();
            library = result?.value?.all_songs || [];
        }
        const byId = new Map(library.map(s => [Number(s.id), s]));

        const queue = [];
        for (const raw of songIds) {
            const song = byId.get(Number(raw));
            if (song) queue.push(song);
        }
        if (!queue.length) return;

        const idx = Math.max(0, Math.min(startIndex, queue.length - 1));
        this.playSong(idx, queue, { type: 'connect', id: null });
    }

    /**
     * Set the local queue from song objects sent by a remote controller.
     * They only carry the display fields, so each one is swapped for the
     * loaded library's full song when it is there.
     * @param {Array<Object>} queueData - Song objects with id, title, artist, etc.
     * @param {number} startIndex
     * @param {number} [startPosition] - seconds to start at
     */
    _connectPlayQueueObjects(queueData, startIndex = 0, startPosition = 0) {
        if (!Array.isArray(queueData) || queueData.length === 0) return;
        const byId = new Map((window.app?.songs || []).map(s => [Number(s.id), s]));
        const queue = queueData.map(s => byId.get(Number(s?.id)) || s);
        const idx = Math.max(0, Math.min(startIndex, queue.length - 1));
        this.playSong(idx, queue, { type: 'connect', id: null });
        this._connectStartAt(startPosition);
    }

    /** Start the song that was just loaded at `position` seconds. */
    _connectStartAt(position) {
        if (!(position > 0) || !this.audio) return;
        const src = this.audio.src;
        // Before metadata this sets the default start position…
        try { this.audio.currentTime = position; } catch (e) { /* not seekable yet */ }
        // …which not every browser honours, so check again once it loaded
        // (unless another song took over in the meantime).
        this.audio.addEventListener('loadedmetadata', () => {
            if (this.audio.src === src && Math.abs(this.audio.currentTime - position) > 2) {
                this.audio.currentTime = position;
            }
        }, { once: true });
    }

    /**
     * Look a song up by id and play it locally. Prefers the current queue,
     * falls back to the app's loaded library, then to a server fetch.
     * @param {number|string} songId
     * @param {number} [position] - seconds to start at
     * @param {number} [index] - where the remote saw the song in our queue
     *  (the queue can hold the same song twice)
     */
    async _connectPlaySongById(songId, position = 0, index = null) {
        const wantedId = Number(songId);

        // 1) Already in the current queue?
        const hinted = Number.isInteger(Number(index)) && index != null ? Number(index) : -1;
        const queueIndex = Number(this.playlist[hinted]?.id) === wantedId
            ? hinted
            : this.playlist.findIndex(s => Number(s.id) === wantedId);
        if (queueIndex !== -1) {
            this.playSong(queueIndex);
            this._connectStartAt(position);
            return;
        }

        // 2) In the app's loaded library?
        /** @type {import('./app.js').RainyApp | undefined} */
        const app = window.app;
        const librarySong = app?.songs?.find(s => Number(s.id) === wantedId);
        if (librarySong) {
            this.playSong(0, [librarySong], { type: 'connect', id: null });
            this._connectStartAt(position);
            return;
        }

        // 3) Fetch from the server.
        const result = await useMusicService().fetch(songId);
        const song = result?.value?.song;
        if (result.error || !song) {
            Logger.warn('Connect: could not resolve song', songId, result.error);
            window.showToast?.('Could not play the requested song', 'error');
            return;
        }
        this.playSong(0, [song], { type: 'connect', id: null });
        this._connectStartAt(position);
    }

    /** Logical volume before the per-stream fade envelopes. */
    getVolume() {
        return this._crossfadeSession?.volume ?? this.audio?.volume ?? 0.8;
    }

    /** Set volume (0..1) and sync both sliders; transient fades don't persist. */
    setVolume(volume, { persist = true } = {}) {
        if (!this.audio || !Number.isFinite(volume)) return;
        const v = Math.max(0, Math.min(1, volume));
        const fade = this._crossfadeSession;
        if (fade) {
            fade.volume = v;
            this.audio.volume = v * Math.cos(fade.progress * Math.PI / 2);
            this.crossfadeAudio.volume = v * Math.sin(fade.progress * Math.PI / 2);
        } else {
            this.audio.volume = v;
        }
        if (persist) {
            try {
                localStorage.setItem('rainy_volume', v.toString());
            } catch (e) { /* ignore */ }
        }
        const pct = Math.round(v * 1000) / 10; // one decimal, matches slider step
        if (this.volumeSlider) this.volumeSlider.value = pct;
        this.updateVolumeGradient();
        if (this.fsVolumeSlider) {
            this.fsVolumeSlider.value = pct;
            this.updateFsVolumeGradient();
        }
    }

    /**
     * Set the repeat mode directly ('none' | 'all' | 'one') and update the UI.
     * Cycles via toggleRepeat() when the target differs from the current mode.
     * @param {'none'|'all'|'one'} mode
     */
    setRepeatMode(mode) {
        const modes = ['none', 'all', 'one'];
        if (!modes.includes(mode) || this.repeatMode === mode) return;
        // toggleRepeat cycles none -> all -> one; at most two cycles needed
        this.toggleRepeat();
        if (this.repeatMode !== mode) this.toggleRepeat();
    }

    /** Open the Rainy Connect device picker. */
    openConnectModal() {
        /** @type {import('./components/connectModal.js').ConnectModal | null} */
        const modal = document.querySelector('rainy-connect-modal');
        if (modal) {
            modal.show();
        } else {
            window.showToast?.('Connect is not available', 'error');
        }
    }

    /** Briefly light up the Connect button when a remote command lands. */
    _connectFlashButton() {
        const btn = document.getElementById('connect-btn');
        if (!btn) return;
        btn.classList.add('remote-active');
        clearTimeout(this._connectFlashTimeout);
        this._connectFlashTimeout = setTimeout(() => btn.classList.remove('remote-active'), 1500);
    }

    /**
     * Stop everything tied to the signed-in session: Connect timers, audio,
     * and locally persisted playback state (which isn't scoped per user).
     */
    shutdownSession() {
        this._stopControllerMode({ quiet: true });
        this._connectDeregister();
        this._connectStreamRetryAt = Infinity; // signed out: stay closed
        clearTimeout(this._connectStartTimer);
        clearTimeout(this._connectAckTimer);
        clearTimeout(this._connectFlashTimeout);
        clearTimeout(this._fsCloseTimer);
        this._fsCloseTimer = null;
        clearTimeout(this._wordTimesPoll);
        this._wordTimesPoll = null;
        clearInterval(this._connectHeartbeatTimer);
        clearInterval(this._connectPollTimer);
        this._connectHeartbeatTimer = null;
        this._connectPollTimer = null;
        if (this._envelopeAbort) {
            this._envelopeAbort.abort();
            this._envelopeAbort = null;
        }
        this._stopLyricsFillLoop();
        this._cancelCrossfade();
        this.radio?.stop?.();
        this.playlist = [];
        this.currentIndex = -1;
        this.currentSong = null;
        this.playbackContext = null;
        this._lastServerSync = 0;
        this._lastServerSyncSig = null;
        this._lastServerSyncPos = null;
        if (this.lightShow) {
            this.lightShow.stop();
        }
        this.lightShowActive = false;
        this.sleepTimer?.cancel();
        if (this._connectChannel) {
            try { this._connectChannel.close(); } catch (_) { /* best effort */ }
            this._connectChannel = null;
        }
        this.hideQueueContextMenu();
        this._closeSleepTimerMenu?.();
        this._closeSpeedMenu?.();
        this._closeEqMenu?.();
        this._closeCrossfadeMenu?.();
        try {
            this.audio.pause();
            this.audio.removeAttribute('src');
            this.audio.load();
            peekAudioGraph(this.audio)?.suspend();
            peekAudioGraph(this.crossfadeAudio)?.suspend();
            this._updatePlayPauseIcon();
        } catch (_) { /* best effort */ }
        try { this.clearPlaybackState(); } catch (_) { /* best effort */ }
    }

    /** Fire-and-forget deregister so we vanish from other devices on unload. */
    _connectDeregister() {
        if (!this._connectDeviceId) return;
        this._connectCloseStream();
        const url = `/api/connect/device/${encodeURIComponent(this._connectDeviceId)}`;
        try {
            // keepalive lets the request outlive the page. (sendBeacon can
            // only POST, and there is no POST route for this.)
            fetch(url, { method: 'DELETE', keepalive: true }).catch(() => { });
        } catch (e) { /* best effort */ }
        // If the page lives on (back/forward cache), the next beat has to
        // bring the queue again.
        this._connectNeedQueue = true;
    }

    /* ========================================================================
       Controller Mode — this player becomes a remote control for another device
       ======================================================================== */

    /**
     * Enter controller mode: stop local playback, mirror the remote device's
     * state on the player bar, and route all controls as Connect commands.
     * @param {{ device_id: string, device_name: string }} device
     */
    _startControllerMode(device) {
        if (!device?.device_id) return;

        // Clean up any existing controller mode first
        if (this._controllerTarget) {
            this._stopControllerMode({ quiet: true });
        }

        // Stop both decks before parking the local queue or mirroring a remote.
        this._cancelCrossfade();
        // Stop local audio (it keeps its place for when we come back) and
        // persist the local state while the queue in memory is still ours.
        if (this.audio) this.audio.pause();
        this.savePlaybackState();

        // From here on the queue panel shows the remote's queue. Park the
        // local one so leaving controller mode puts it back untouched.
        this._controllerLocal = {
            playlist: this.playlist,
            currentIndex: this.currentIndex,
            queueModified: this.queueModified,
            queueOperations: this.queueOperations,
        };
        this.isPlaying = false;

        this._controllerTarget = { device_id: device.device_id, device_name: device.device_name };
        this._controllerState = null;
        this._controllerStateAt = 0;
        this._controllerQueue = [];
        this._controllerQueueHash = '';
        this._controllerCoverSrc = undefined;
        this._controllerPendingAck = 0;
        this._controllerPendingAckAt = 0;
        this._controllerLastOk = Date.now();
        this._controllerPollBusy = false;

        // Show the controller banner
        this._showControllerBanner(device.device_name);

        // Immediately fetch remote state, then poll every 1s
        this._controllerPoll();
        this._controllerPollTimer = setInterval(() => this._controllerPoll(), 1000);
        // The remote's state arrives once a second; keep the bar moving in
        // between instead of stepping (and trailing) with the polls.
        this._controllerTickTimer = setInterval(() => this._controllerTick(), 200);

        window.showToast?.(t('Controlling {name}', { name: device.device_name }), 'success');
    }

    /**
     * Exit controller mode and restore local player state.
     * @param {{ quiet?: boolean }} [options] - `quiet` skips the toast
     */
    _stopControllerMode({ quiet = false } = {}) {
        if (!this._controllerTarget) return;
        this._controllerTarget = null;
        this._controllerState = null;
        if (this._controllerPollTimer) {
            clearInterval(this._controllerPollTimer);
            this._controllerPollTimer = null;
        }
        if (this._controllerTickTimer) {
            clearInterval(this._controllerTickTimer);
            this._controllerTickTimer = null;
        }
        this._hideControllerBanner();

        // Put the local queue back where the remote's was mirrored
        const local = this._controllerLocal;
        this._controllerLocal = null;
        if (local) {
            this.playlist = local.playlist;
            this.currentIndex = local.currentIndex;
            this.queueModified = local.queueModified;
            this.queueOperations = local.queueOperations;
        }
        this.isPlaying = !!this.audio && !this.audio.paused;

        // Restore player bar to local state
        this._paintLocalPlayerBar();
        if (!quiet) window.showToast?.('Back to local playback', 'info');
        // A player again: show up on the other devices without waiting
        this._connectNeedQueue = true;
        this._connectHeartbeat();
    }

    /** Repaint everything controller mode painted with the remote's state. */
    _paintLocalPlayerBar() {
        if (this.currentSong) {
            this.updateNowPlaying(this.currentSong);
        } else {
            if (this.nowPlayingTitle) this.nowPlayingTitle.textContent = t('Nothing playing');
            if (this.nowPlayingArtist) this.nowPlayingArtist.textContent = t('Select a song to play');
            if (this.nowPlayingArtwork) this.nowPlayingArtwork.innerHTML = '';
            if (this.fsTitle) this.fsTitle.textContent = t('Nothing playing');
            if (this.fsArtist) this.fsArtist.textContent = t('Select a song to play');
            if (this.fsArtwork) this.fsArtwork.innerHTML = '';
            if (this.fsBackdrop) this.fsBackdrop.style.backgroundImage = 'none';
        }
        this._updatePlayPauseIcon();

        // Progress + time labels
        const duration = this.audio?.duration || 0;
        const position = this.audio?.currentTime || 0;
        this._paintProgress(position, duration);

        // Volume
        if (this.audio) this.setVolume(this.getVolume());

        // Shuffle / repeat
        this._paintToggleButtons(this.isShuffle, this.repeatMode !== 'none');

        this.renderFullscreenQueue();
        if (this.lyricsActive && this.currentSong && !this.currentSong.videoId) {
            this.loadLyrics(this.currentSong.id);
        }
    }

    /** Progress bars and time labels, main bar and fullscreen. */
    _paintProgress(position, duration) {
        const width = duration > 0 ? `${Math.min(100, (position / duration) * 100)}%` : '0%';
        if (this.progressFill) this.progressFill.style.width = width;
        if (this.fsProgressFill) this.fsProgressFill.style.width = width;
        if (this.currentTimeEl) this.currentTimeEl.textContent = this.formatTime(position);
        if (this.totalTimeEl) this.totalTimeEl.textContent = this.formatTime(duration);
        if (this.fsCurrentTimeEl) this.fsCurrentTimeEl.textContent = this.formatTime(position);
        if (this.fsTotalTimeEl) this.fsTotalTimeEl.textContent = this.formatTime(duration);
    }

    /** Highlight of the shuffle and repeat buttons, main bar and fullscreen. */
    _paintToggleButtons(shuffleOn, repeatOn) {
        const paint = (btn, on) => {
            if (!btn) return;
            const color = on ? 'var(--accent-primary)' : '';
            btn.style.color = color;
            const svg = btn.querySelector('svg');
            if (svg) svg.style.fill = color;
        };
        paint(this.shuffleBtn, shuffleOn);
        paint(this.fsShuffleBtn, shuffleOn);
        paint(this.repeatBtn, repeatOn);
        paint(this.fsRepeatBtn, repeatOn);
    }

    /** @returns {boolean} true when this player is in controller mode */
    get isControllerMode() {
        return !!this._controllerTarget;
    }

    /**
     * Queue edits have no remote command yet. Applying them here while the
     * panel shows the controlled device's queue would only edit the mirror
     * (and be undone by the next state update).
     */
    _blockedWhileControlling() {
        if (!this.isControllerMode) return false;
        window.showToast?.("Can't edit the queue of a device you're controlling", 'info');
        return true;
    }

    /** Send a command to the controlled device. */
    async _controllerCommand(command, args = {}) {
        const target = this._controllerTarget;
        if (!target) return;
        // Hold back state snapshots from the moment the command leaves.
        this._controllerPendingAckAt = Date.now();
        const result = await useConnectService().sendCommand(target.device_id, command, args);
        if (this._controllerTarget !== target) return;
        if (result.error) {
            Logger.warn('Controller command failed:', command, result.error);
            // Nothing to wait for: show the device's real state again.
            this._controllerPendingAck = 0;
            window.showToast?.(ConnectService.refused(result)
                ? 'That device is offline'
                : "Couldn't reach the device", 'error');
            return;
        }
        const id = Number(result.value?.command_id) || 0;
        if (id > this._controllerPendingAck) {
            this._controllerPendingAck = id;
            this._controllerPendingAckAt = Date.now();
        }
    }

    /**
     * Show the expected result of a command right away. The next state the
     * device reports after applying it replaces this.
     * @param {Object} changes - fields of the remote state the command sets
     */
    _controllerEcho(changes) {
        if (!this._controllerState) return;
        // Bank the time that passed since the snapshot before restarting its
        // clock, or the bar jumps back by that much.
        this._controllerState.position = connectLivePosition(this._controllerState, this._controllerStateAt);
        this._controllerState.state_age = 0;
        Object.assign(this._controllerState, changes);
        this._controllerStateAt = performance.now();
        this._mirrorControllerState(this._controllerState);
    }

    /** Advance the progress bar between polls of the controlled device. */
    _controllerTick() {
        const device = this._controllerState;
        if (!device || !device.is_playing || this.isDraggingProgress) return;
        this._paintProgress(connectLivePosition(device, this._controllerStateAt), device.duration || 0);
    }

    /** Poll the controlled device's state and mirror it on the player bar. */
    async _controllerPoll() {
        const target = this._controllerTarget;
        // One poll in flight at a time: overlapping ones could land out of
        // order and replay an older state.
        if (!target || this._controllerPollBusy) return;
        this._controllerPollBusy = true;
        try {
            const result = await useConnectService().getDevice(target.device_id, this._controllerQueueHash);
            if (this._controllerTarget !== target) return; // left or switched meanwhile
            const device = result?.value?.device;
            if (!device || device.online === false) {
                // Unreachable server, pruned row or a device that stopped
                // heartbeating: keep the last state on screen and give it
                // time to come back before giving up. Time-based on purpose —
                // counting failed polls gave up after five seconds of bad
                // network.
                if (Date.now() - this._controllerLastOk > 15000) {
                    this._stopControllerMode({ quiet: true });
                    window.showToast?.('Controlled device went offline', 'info');
                }
                return;
            }
            this._controllerLastOk = Date.now();

            // The queue only travels when it changed
            if (device.queue_unchanged) {
                device.queue = this._controllerQueue;
            } else {
                this._controllerQueue = Array.isArray(device.queue) ? device.queue : [];
                device.queue = this._controllerQueue;
                this._controllerQueueHash = device.queue_hash || '';
            }

            // A snapshot taken before the device applied our last command
            // would undo what the bar already shows. Wait for the device to
            // acknowledge it — or 5s, for devices on an older client that
            // never does.
            if ((Number(device.last_cmd_id) || 0) < this._controllerPendingAck
                && Date.now() - this._controllerPendingAckAt < 5000) {
                return;
            }

            this._controllerState = device;
            this._controllerStateAt = performance.now();
            this._mirrorControllerState(device);
        } finally {
            this._controllerPollBusy = false;
        }
    }

    /** Update the player bar UI to reflect the remote device's state. */
    _mirrorControllerState(device) {
        // Now-playing info (player bar + fullscreen player)
        const title = device.song_title || t('Nothing playing');
        const artist = device.song_artist || (device.song_title ? '' : t('Select a song to play'));
        if (this.nowPlayingTitle) this.nowPlayingTitle.textContent = title;
        if (this.nowPlayingArtist) this.nowPlayingArtist.textContent = artist;
        if (this.fsTitle) this.fsTitle.textContent = title;
        if (this.fsArtist) this.fsArtist.textContent = artist;

        // Artwork: only touch the DOM when the cover changes. (Comparing with
        // img.src never matched — it is absolute — so the image was rebuilt,
        // and flickered, on every poll.)
        const coverSrc = device.cover_path
            ? `/api/music/cover/${encodeURIComponent(device.cover_path)}`
            : null;
        if (coverSrc !== this._controllerCoverSrc) {
            this._controllerCoverSrc = coverSrc;
            const html = coverSrc ? `<img src="${coverSrc}" alt="">` : '';
            if (this.nowPlayingArtwork) this.nowPlayingArtwork.innerHTML = html;
            if (this.fsArtwork) this.fsArtwork.innerHTML = html;
            if (this.fsBackdrop) this.fsBackdrop.style.backgroundImage = coverSrc ? `url(${coverSrc})` : 'none';
        }

        // Queue: mirror the remote queue into the queue panel. (The local
        // queue is parked in _controllerLocal meanwhile.)
        const remoteQueue = Array.isArray(device.queue) ? device.queue : [];
        const remoteIndex = device.queue_index ?? 0;
        if (this.playlist !== remoteQueue || remoteIndex !== this.currentIndex) {
            this.playlist = remoteQueue;
            this.currentIndex = remoteIndex;
            this.renderFullscreenQueue();
        }

        // Lyrics: load for the remote song when it changes
        const remoteSongId = device.song_id;
        if (remoteSongId != null && remoteSongId !== this.lyricsSongId && this.lyricsActive) {
            this.loadLyrics(remoteSongId);
        }

        // Play/pause icon
        this.isPlaying = !!device.is_playing;
        this._updatePlayPauseIcon();

        // Progress bar + time labels
        if (!this.isDraggingProgress) {
            this._paintProgress(connectLivePosition(device, this._controllerStateAt), device.duration || 0);
        }

        // Volume (not while the user is holding the slider)
        const vol = Math.max(0, Math.min(100, device.volume ?? 80));
        if (this.volumeSlider && document.activeElement !== this.volumeSlider) {
            this.volumeSlider.value = vol;
            this.updateVolumeGradient?.();
        }
        if (this.fsVolumeSlider && document.activeElement !== this.fsVolumeSlider) {
            this.fsVolumeSlider.value = vol;
            this.updateFsVolumeGradient?.();
        }

        // Shuffle / repeat visual state
        this._paintToggleButtons(!!device.is_shuffled, normalizeRepeat(device.repeat_mode) !== 'none');
    }

    /** Show the 'Controlling: X' banner above the player bar. */
    _showControllerBanner(deviceName) {
        this._hideControllerBanner();
        const banner = document.createElement('div');
        banner.id = 'controller-banner';
        banner.className = 'controller-banner';
        banner.innerHTML = `
            <span class="controller-banner-icon">📡</span>
            <span class="controller-banner-text">${t('Controlling {name}', { name: `<strong>${Utils.escapeHtml(deviceName)}</strong>` })}</span>
            <button class="controller-banner-stop" title="${t('Stop controlling')}">${t('Stop')}</button>
        `;
        banner.querySelector('.controller-banner-stop').addEventListener('click', () => this._stopControllerMode());
        const playerBar = document.querySelector('.player-bar');
        if (playerBar) {
            playerBar.parentNode.insertBefore(banner, playerBar);
        }
        this._controllerBanner = banner;
    }

    _hideControllerBanner() {
        if (this._controllerBanner) {
            this._controllerBanner.remove();
            this._controllerBanner = null;
        }
    }

    /** Update the play/pause button icons based on this.isPlaying. */
    _updatePlayPauseIcon() {
        if (this.iconPlay) this.iconPlay.classList.toggle('hidden', this.isPlaying);
        if (this.iconPause) this.iconPause.classList.toggle('hidden', !this.isPlaying);
        if (this.fsIconPlay) this.fsIconPlay.classList.toggle('hidden', this.isPlaying);
        if (this.fsIconPause) this.fsIconPause.classList.toggle('hidden', !this.isPlaying);
    }

    /**
     * Save current playback state to localStorage
     * Stores essential data (song ID, context, time)
     * For modified queues, stores only the operations (add/remove) for space efficiency
     */
    savePlaybackState() {
        // While controlling another device the queue in memory is ITS queue;
        // saving it would make it this player's resume state.
        if (this.isControllerMode) return;
        if (this.currentIndex < 0 || !this.playlist.length) return;

        const song = this.playlist[this.currentIndex];
        if (!song) return;

        // Preview/discover tracks are ephemeral (videoId-based, not in the
        // library) — don't persist resume state or push to the cross-device
        // sync.
        if (song.videoId) return;

        const state = {
            songId: song.id,
            currentTime: this.audio.currentTime || 0,
            currentIndex: this.currentIndex,
            context: this.playbackContext
        };

        // If queue has been modified, save only the operations (much smaller than full queue)
        if (this.queueModified && this.queueOperations.length > 0) {
            state.queueOperations = this.queueOperations;
        }

        try {
            localStorage.setItem('rainy_playback_state', JSON.stringify(state));
        } catch (e) {
            Logger.warn('Failed to save playback state:', e);
        }

        // Also push to server for cross-device sync (throttled)
        this._syncStateToServer();
    }

    /**
     * Start a new listen for a song (finalises the previous one).
     * @param {Object} song
     */
    _startListenTracking(song) {
        this._listenTracker.begin(song, this.audio.currentTime || 0);
    }

    /** Called on every timeupdate — feeds real playback progress to the tracker. */
    _tickListenTracking() {
        this._listenTracker.tick({
            position: this.audio.currentTime || 0,
            playing: !this.audio.paused && !this.audio.ended,
            rate: this.audio.playbackRate || 1,
            duration: this.audio.duration,
        });
    }

    /** Finalise the current listen (song ended / skipped). */
    _flushListenTracking() {
        this._listenTracker.end();
    }

    /**
     * Push current playback state to the server for cross-device sync.
     * Throttled and deduped to avoid re-uploading unchanged queues/objects.
     */
    _syncStateToServer() {
        if (this.currentIndex < 0 || !this.playlist.length) return;
        const song = this.playlist[this.currentIndex];
        if (!song || song.id == null) return;

        const now = Date.now();
        const queueSig = this.playlist.map(s => (s ? (s.id ?? s.videoId ?? '') : '')).join(',');
        const stateSig = `${song.id}|${this.currentIndex}|${this.isPlaying ? 1 : 0}|${queueSig}`;
        const changed = stateSig !== this._lastServerSyncSig;
        const pos = Math.floor(this.audio.currentTime || 0);

        if (!changed) {
            if (!this.isPlaying && pos === this._lastServerSyncPos) return;
            if (this._lastServerSync && now - this._lastServerSync < 15000) return;
        }

        this._lastServerSync = now;
        this._lastServerSyncSig = stateSig;
        this._lastServerSyncPos = pos;

        const compactQueue = this.playlist.map(s => {
            if (!s) return s;
            if (s.id != null) return s.id;
            return {
                videoId: s.videoId,
                title: s.title,
                artist: s.artist,
                album: s.album,
                duration: s.duration,
                cover_url: s.cover_url,
            };
        });

        try {
            usePlaybackService().saveState(
                song.id,
                this.audio.currentTime || 0,
                compactQueue,
                this.currentIndex,
                this.isPlaying
            );
        } catch (e) {
            Logger.warn('Failed to sync state to server:', e);
        }
    }

    /**
     * Restore playback state from localStorage
     * @returns {Object|null} The restored state object, or null if none exists
     */
    getStoredPlaybackState() {
        try {
            const stored = localStorage.getItem('rainy_playback_state');
            if (stored) {
                return JSON.parse(stored);
            }
        } catch (e) {
            Logger.warn('Failed to restore playback state:', e);
        }
        return null;
    }

    /**
     * Restore a song from saved state (does not auto-play)
     * @param {Object} state - The playback state object (songId, currentTime, context)
     * @param {Array} queue - The queue/playlist to use
     * @param {boolean} autoPlay - Whether to auto-play the song
     */
    restoreFromState(state, queue, autoPlay = false) {
        if (!state || !state.songId || !queue || !queue.length) return;

        this.playlist = queue;
        this.playbackContext = state.context || { type: 'library', id: null };

        // Use stored currentIndex if available (for modified queues with possible duplicates)
        // Fall back to findIndex for normal cases
        let songIndex;
        if (typeof state.currentIndex === 'number' && state.currentIndex >= 0 && state.currentIndex < queue.length) {
            // Verify the song at the stored index matches
            if (queue[state.currentIndex] && queue[state.currentIndex].id === state.songId) {
                songIndex = state.currentIndex;
            } else {
                // Index doesn't match, fall back to findIndex
                songIndex = queue.findIndex(s => s.id === state.songId);
            }
        } else {
            songIndex = queue.findIndex(s => s.id === state.songId);
        }

        if (songIndex === -1) return; // Song not found in queue

        this.currentIndex = songIndex;
        const song = this.playlist[this.currentIndex];

        // Set up audio source
        const streamUrl = `/api/music/stream/${song.id}`;
        this.audio.src = streamUrl;

        // Restore position when metadata is loaded
        const savedTime = state.currentTime || 0;
        if (savedTime > 0) {
            const onLoadedMetadata = () => {
                if (savedTime < this.audio.duration) {
                    this.audio.currentTime = savedTime;
                }
                this.audio.removeEventListener('loadedmetadata', onLoadedMetadata);
            };
            this.audio.addEventListener('loadedmetadata', onLoadedMetadata);
        }

        // Update UI
        this.updateNowPlaying(song);

        if (autoPlay) {
            this.audio.play().catch(err => {
                Logger.log('Auto-play blocked, waiting for user interaction');
            });
        }
    }

    /**
     * Clear saved playback state
     */
    clearPlaybackState() {
        localStorage.removeItem('rainy_playback_state');
    }
}
