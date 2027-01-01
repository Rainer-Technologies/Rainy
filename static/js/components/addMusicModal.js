import { Logger } from "../helper/logger.js";
import { Utils } from "../modules/utils.js";
import { useMusicService } from "../services/music.js";
import { useImportJobsService } from "../services/importJobs.js";
import { I } from "./icon.js";
import { a, Component, H, h, on, Ref, useRef } from "./index.js";
import { Modal } from "./modal.js";
import { t } from "../i18n/index.js";

export class AddMusicModal extends Component {
    static componentName = 'rainy-add-music-modal';

    created() {
        /** @type {Ref<HTMLDivElement>} */
        this._dropzone = useRef(null);
        /** @type {Ref<HTMLInputElement>} */
        this._fileInput = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._uploadProgress = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._uploadProgressFill = useRef(null);
        /** @type {Ref<HTMLSpanElement>} */
        this._uploadStatus = useRef(null);

        /** @type {Ref<HTMLInputElement>} */
        this._youtubeInput = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._youtubeImportBtn = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._youtubeStatus = useRef(null);
        /** @type {Ref<HTMLSpanElement>} */
        this._youtubeStatusText = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._youtubeProgressFill = useRef(null);

        /** @type {Ref<HTMLInputElement>} */
        this._playlistInput = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._playlistImportBtn = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._playlistStatus = useRef(null);
        /** @type {Ref<HTMLSpanElement>} */
        this._playlistStatusText = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._playlistProgressFill = useRef(null);

        /** @type {Ref<HTMLInputElement>} */
        this._spotifySongInput = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._spotifySongImportBtn = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spotifySongStatus = useRef(null);
        /** @type {Ref<HTMLSpanElement>} */
        this._spotifySongStatusText = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spotifySongProgressFill = useRef(null);

        /** @type {Ref<HTMLInputElement>} */
        this._spotifyPlaylistInput = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._spotifyPlaylistImportBtn = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spotifyPlaylistStatus = useRef(null);
        /** @type {Ref<HTMLSpanElement>} */
        this._spotifyPlaylistStatusText = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spotifyPlaylistProgressFill = useRef(null);

        /** @type {Ref<HTMLInputElement>} */
        this._youtubeBgToggle = useRef(null);
        /** @type {Ref<HTMLInputElement>} */
        this._spotifyBgToggle = useRef(null);

        /** @type {Ref<HTMLButtonElement>} */
        this._methodUploadBtn = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._methodYoutubeBtn = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._methodSpotifyBtn = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._uploadPane = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._youtubePane = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spotifyPane = useRef(null);

        /** @type {Ref<HTMLButtonElement>} */
        this._ytSongTab = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._ytPlaylistTab = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._ytSongContent = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._ytPlaylistContent = useRef(null);

        /** @type {Ref<HTMLButtonElement>} */
        this._spSongTab = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._spPlaylistTab = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spSongContent = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spPlaylistContent = useRef(null);

        this.set('current-method', 'upload', { silent: true });
        this.set('youtube-tab', 'song', { silent: true });
        this.set('spotify-tab', 'song', { silent: true });

        this.watch('current-method', (_path, _oldValue, methodName) => {
            const methods = [
                ['upload', this._methodUploadBtn, this._uploadPane],
                ['youtube', this._methodYoutubeBtn, this._youtubePane],
                ['spotify', this._methodSpotifyBtn, this._spotifyPane],
            ];
            for (const [name, btn, pane] of methods) {
                const active = name === methodName;
                if (btn.value) {
                    btn.value.classList.toggle('active', active);
                    btn.value.setAttribute('aria-pressed', active ? 'true' : 'false');
                }
                if (pane.value) {
                    pane.value.classList.toggle('active', active);
                }
            }
        });

        this.watch('youtube-tab', (_path, _oldValue, tabName) => {
            const isSong = tabName === 'song';
            if (this._ytSongTab.value) {
                this._ytSongTab.value.classList.toggle('active', isSong);
                this._ytSongTab.value.setAttribute('aria-selected', isSong ? 'true' : 'false');
            }
            if (this._ytPlaylistTab.value) {
                this._ytPlaylistTab.value.classList.toggle('active', !isSong);
                this._ytPlaylistTab.value.setAttribute('aria-selected', !isSong ? 'true' : 'false');
            }
            this._ytSongContent.value?.classList.toggle('hidden', !isSong);
            this._ytPlaylistContent.value?.classList.toggle('hidden', isSong);
        });

        this.watch('spotify-tab', (_path, _oldValue, tabName) => {
            const isSong = tabName === 'song';
            if (this._spSongTab.value) {
                this._spSongTab.value.classList.toggle('active', isSong);
                this._spSongTab.value.setAttribute('aria-selected', isSong ? 'true' : 'false');
            }
            if (this._spPlaylistTab.value) {
                this._spPlaylistTab.value.classList.toggle('active', !isSong);
                this._spPlaylistTab.value.setAttribute('aria-selected', !isSong ? 'true' : 'false');
            }
            this._spSongContent.value?.classList.toggle('hidden', !isSong);
            this._spPlaylistContent.value?.classList.toggle('hidden', isSong);
        });
    }

    show() {
        this.root.show();
        this.set('current-method', 'upload');
        this.set('youtube-tab', 'song');
        this.set('spotify-tab', 'song');
        if (this._youtubeInput.value) this._youtubeInput.value.value = '';
        if (this._fileInput.value) this._fileInput.value.value = '';
        if (this._playlistInput.value) this._playlistInput.value.value = '';
        if (this._spotifySongInput.value) this._spotifySongInput.value.value = '';
        if (this._spotifyPlaylistInput.value) this._spotifyPlaylistInput.value.value = '';
        this._uploadProgress.value?.classList.add('hidden');
        this._youtubeStatus.value?.classList.add('hidden');
        this._playlistStatus.value?.classList.add('hidden');
        this._spotifySongStatus.value?.classList.add('hidden');
        this._spotifyPlaylistStatus.value?.classList.add('hidden');
        if (this._youtubeBgToggle.value) this._youtubeBgToggle.value.checked = true;
        if (this._spotifyBgToggle.value) this._spotifyBgToggle.value.checked = true;
    }

    hide() {
        this.root.hide();
    }

    hasActions() {
        return this.root.hasActions();
    }

    switchMethod(methodName) {
        this.set('current-method', methodName);
    }

    switchYouTubeTab(tabName) {
        this.set('youtube-tab', tabName);
    }

    switchSpotifyTab(tabName) {
        this.set('spotify-tab', tabName);
    }

    _onPlaylistKeyPress = (e) => {
        if (e.key === 'Enter') {
            this.importPlaylistFromYouTube();
        }
    };

    _onSpotifySongKeyPress = (e) => {
        if (e.key === 'Enter') {
            this.importFromSpotify();
        }
    };

    _onSpotifyPlaylistKeyPress = (e) => {
        if (e.key === 'Enter') {
            this.importPlaylistFromSpotify();
        }
    };

    _onDropzoneClick = () => {
        this._fileInput.value?.click();
    };

    _onDragOver = (e) => {
        e.preventDefault();
        this._dropzone.value?.classList.add('dragover');
    };

    _onDragLeave = () => {
        this._dropzone.value?.classList.remove('dragover');
    };

    _onDrop = (e) => {
        e.preventDefault();
        this._dropzone.value?.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) {
            this.uploadFiles(e.dataTransfer.files);
        }
    };

    _onFileChange = (e) => {
        if (e.target.files.length > 0) {
            this.uploadFiles(e.target.files);
        }
    };

    _onYouTubeKeyPress = (e) => {
        if (e.key === 'Enter') {
            this.importFromYouTube();
        }
    };

    async uploadFiles(files) {
        const fileList = Array.from(files || []);
        if (!fileList.length || this._uploading) return;

        const dropzone = this._dropzone.value;
        const progress = this._uploadProgress.value;
        const progressFill = this._uploadProgressFill.value;
        const statusText = this._uploadStatus.value;

        this._uploading = true;
        dropzone.classList.add('hidden');
        progress.classList.remove('hidden');
        progressFill.style.width = '0%';

        const total = fileList.length;
        let uploaded = 0;
        let duplicates = 0;
        let failed = 0;

        try {
            for (let i = 0; i < total; i++) {
                const file = fileList[i];
                statusText.textContent = total === 1
                    ? t('Uploading {name}...', { name: file.name })
                    : t('Uploading {current} / {total}: {name}', { current: i + 1, total, name: file.name });
                progressFill.style.width = `${Math.round((i / total) * 100)}%`;

                const formData = new FormData();
                formData.append('files', file);

                try {
                    const response = await fetch('/api/music/upload', {
                        method: 'POST',
                        body: formData
                    });

                    if (response.status === 401 || response.status === 403) {
                        failed += total - i;
                        break;
                    }
                    if (!response.ok) {
                        failed += 1;
                    } else {
                        const result = await response.json();
                        const fileUploaded = Number(result.uploaded) || 0;
                        const fileDuplicates = Number(result.duplicates) || (result.duplicate ? 1 : 0);
                        const fileErrors = Array.isArray(result.errors) ? result.errors.length : 0;

                        uploaded += fileUploaded;
                        duplicates += fileDuplicates;
                        if (fileErrors > 0) {
                            failed += fileErrors;
                        } else if (fileUploaded === 0 && fileDuplicates === 0) {
                            failed += 1;
                        }
                    }
                } catch (error) {
                    Logger.error('Upload error:', file.name, error);
                    failed += 1;
                }

                progressFill.style.width = `${Math.round(((i + 1) / total) * 100)}%`;
            }

            if (this._fileInput.value) this._fileInput.value.value = '';

            if (uploaded === 0 && duplicates === 0 && failed > 0) {
                statusText.textContent = t('Upload failed. Please try again.');
            } else {
                progressFill.style.width = '100%';
                if (duplicates === 0 && failed === 0) {
                    statusText.textContent = t('Successfully uploaded {count} files!', { count: uploaded });
                } else {
                    const parts = [];
                    if (uploaded > 0) parts.push(t('{count} uploaded', { count: uploaded }));
                    if (duplicates > 0) parts.push(t('{count} duplicate', { count: duplicates }));
                    if (failed > 0) parts.push(t('{count} failed', { count: failed }));
                    statusText.textContent = parts.join(', ');
                }

                setTimeout(() => {
                    this.hide();
                    window.app?.loadLibrary();
                }, 1500);
            }
        } catch (error) {
            Logger.error('Upload error:', error);
            statusText.textContent = t('Upload failed. Please try again.');
        } finally {
            this._uploading = false;
            setTimeout(() => {
                dropzone.classList.remove('hidden');
                progress.classList.add('hidden');
            }, 2000);
        }
    }

    /**
     * If the "process in background" toggle is on for the given source, enqueue
     * the import as a background job and return true (caller should stop).
     * Otherwise returns false so the caller proceeds with the foreground import.
     * @param {'youtube'|'spotify'} source
     * @param {'song'|'playlist'} kind
     * @param {string} url
     * @returns {Promise<boolean>}
     */
    async _tryBackgroundImport(source, kind, url) {
        const toggle = source === 'youtube' ? this._youtubeBgToggle.value : this._spotifyBgToggle.value;
        if (!toggle || !toggle.checked) return false;

        // Playlist imports: resolve a name collision up front so the queued job
        // carries the user's choice (replace / add / new) instead of silently
        // defaulting to "add" and never updating the playlist order.
        let conflictMode;
        if (kind === 'playlist') {
            conflictMode = await this._resolvePlaylistConflict(source, url);
            if (conflictMode === null) return true; // user cancelled — enqueue nothing
        }

        const data = await useImportJobsService().enqueue(source, kind, url, conflictMode);
        if (data.error) {
            const msg = data.error.error || data.error.message || 'Failed to queue background import';
            Utils.showToast(msg, 'error', 5000);
            return false; // fall back to foreground import on failure
        }

        Utils.showToast('Import queued — track it in Settings → Jobs', 'success', 4000);
        setTimeout(() => this.hide(), 800);
        return true;
    }

    /**
     * Precheck an import for a playlist-name collision and, if one exists, ask
     * the user whether to add to the existing playlist, override it, or create
     * a new one. Resolves to a conflict_mode ('add' | 'override' | 'new') or
     * null if the user cancelled. When there is no collision, resolves to
     * undefined (create normally).
     */
    async _resolvePlaylistConflict(source, url) {
        const pre = await useMusicService().precheckImportPlaylist(source, url);
        if (pre.error || !pre.value) {
            // Precheck failed (e.g. couldn't read the playlist). Let the import
            // proceed and surface the real error there.
            return undefined;
        }
        if (!pre.value.exists) return undefined;

        const name = pre.value.playlist_name;
        return new Promise((resolve) => {
            const overlay = h.div(a.class('modal-overlay'),
                h.div(a.class('modal-content', 'am-conflict-modal'),
                    h.div(a.class('modal-header'),
                        h.div(a.class('modal-header-info'),
                            h.div(a.class('modal-icon'), I.Note()),
                            h.div(a.class('modal-header-title'),
                                h.h2(t('Playlist already exists')),
                                h.p(a.class('modal-subtitle'), t('“{name}” is already in your library', { name }))
                            )
                        )
                    ),
                    h.div(a.class('modal-body'),
                        h.p(a.class('am-conflict-copy'),
                            t('A playlist with this name already exists. Replace it to update its songs and order, or add only the new songs while keeping the current order.')),
                        h.div(a.class('modal-actions'),
                            h.button(a.type('button'), a.class('btn'), on.click(() => done('new')), t('Create new')),
                            h.button(a.type('button'), a.class('btn', 'btn-danger'), on.click(() => done('override')), t('Replace')),
                            h.button(a.type('button'), a.class('btn', 'btn-primary'), on.click(() => done('add')), t('Add new songs'))
                        )
                    )
                )
            );
            const onKeyDown = (ev) => {
                if (ev.key === 'Escape') done(null);
            };
            const done = (mode) => {
                document.removeEventListener('keydown', onKeyDown);
                overlay.remove();
                resolve(mode);
            };
            document.addEventListener('keydown', onKeyDown);
            // Cancel on backdrop click.
            overlay.addEventListener('click', (ev) => {
                if (ev.target === overlay) done(null);
            });
            document.body.appendChild(overlay);
        });
    }

    async importFromYouTube() {
        const urlInput = this._youtubeInput.value;
        const importBtn = this._youtubeImportBtn.value;
        const status = this._youtubeStatus.value;
        const statusText = this._youtubeStatusText.value;
        const progressFill = this._youtubeProgressFill.value;

        const url = urlInput.value.trim();
        if (!url) {
            urlInput.focus();
            return;
        }

        if (await this._tryBackgroundImport('youtube', 'song', url)) {
            urlInput.value = '';
            return;
        }

        importBtn.disabled = true;
        status.classList.remove('hidden');
        progressFill.style.width = '0%';

        const updateProgress = (percent, message) => {
            progressFill.style.width = `${percent}%`;
            statusText.textContent = t(message);
        };

        updateProgress(10, 'Connecting to YouTube...');

        let currentProgress = 10;
        const progressInterval = setInterval(() => {
            if (currentProgress < 85) {
                currentProgress += Math.random() * 5;
                const messages = [
                    'Fetching video info...',
                    'Downloading audio...',
                    'Converting to MP3...',
                    'Downloading cover art...'
                ];
                const messageIndex = Math.min(Math.floor(currentProgress / 25), messages.length - 1);
                updateProgress(currentProgress, messages[messageIndex]);
            }
        }, 500);

        let data;
        try {
            data = await useMusicService().YouTube.import(url);
        } finally {
            clearInterval(progressInterval);
        }

        if (data.error) {
            Logger.error(data.error);

            importBtn.disabled = false;
            status.classList.add('hidden');
            progressFill.style.width = '0%';

            const errorMessage = data.error.error || data.error.message || 'Failed to import from YouTube. Please check the URL and try again.';
            Utils.showToast(errorMessage, 'error', 5000);

            return;
        }

        const result = data.value;
        if (!result) return Logger.error('unreachable');

        // Check if song already existed
        if (result.already_exists) {
            updateProgress(100, 'Song already in library');
            Utils.showToast(t('"{title}" by {artist} already exists', { title: result.title, artist: result.artist }), 'error', 4000);
            setTimeout(() => {
                status.classList.add('hidden');
                progressFill.style.width = '0%';
                urlInput.value = '';
            }, 1500);
            importBtn.disabled = false;
            return;
        }

        updateProgress(100, `✓ ${t('Imported: {title}', { title: result.title || t('song') })}`);
        setTimeout(() => {
            this.hide();
            window.app?.loadLibrary();
        }, 1500);

        importBtn.disabled = false;
    }

    async importPlaylistFromYouTube() {
        const urlInput = this._playlistInput.value;
        const importBtn = this._playlistImportBtn.value;
        const status = this._playlistStatus.value;
        const statusText = this._playlistStatusText.value;
        const progressFill = this._playlistProgressFill.value;

        const url = urlInput.value.trim();
        if (!url) {
            urlInput.focus();
            return;
        }

        if (await this._tryBackgroundImport('youtube', 'playlist', url)) {
            urlInput.value = '';
            return;
        }

        importBtn.disabled = true;
        status.classList.remove('hidden');
        progressFill.style.width = '0%';

        const updateProgress = (percent, message) => {
            progressFill.style.width = `${percent}%`;
            statusText.textContent = t(message);
        };

        updateProgress(5, 'Checking for conflicts...');

        const conflictMode = await this._resolvePlaylistConflict('youtube', url);
        if (conflictMode === null) {
            importBtn.disabled = false;
            status.classList.add('hidden');
            progressFill.style.width = '0%';
            return;
        }

        updateProgress(10, 'Fetching playlist...');

        const data = await useMusicService().YouTube.importPlaylist(url, (event) => {
            updateProgress(event.percent, event.message);
        }, conflictMode);

        if (data.error) {
            Logger.error(data.error);

            importBtn.disabled = false;
            status.classList.add('hidden');
            progressFill.style.width = '0%';

            const errorMessage = data.error.error || data.error.message || 'Failed to import playlist. Please check the URL and try again.';
            Utils.showToast(errorMessage, 'error', 5000);

            return;
        }

        const result = data.value;
        if (!result) return Logger.error('unreachable');

        updateProgress(100, `✓ ${t('Imported: {count} songs to "{name}"', { count: result.song_count, name: result.playlist_name })}`);
        setTimeout(() => {
            this.hide();
            window.app?.loadLibrary();
            window.app?.loadPlaylists();
        }, 2000);

        importBtn.disabled = false;
    }

    async importFromSpotify() {
        const urlInput = this._spotifySongInput.value;
        const importBtn = this._spotifySongImportBtn.value;
        const status = this._spotifySongStatus.value;
        const statusText = this._spotifySongStatusText.value;
        const progressFill = this._spotifySongProgressFill.value;

        const url = urlInput.value.trim();
        if (!url) {
            urlInput.focus();
            return;
        }

        if (await this._tryBackgroundImport('spotify', 'song', url)) {
            urlInput.value = '';
            return;
        }

        importBtn.disabled = true;
        status.classList.remove('hidden');
        progressFill.style.width = '0%';

        const updateProgress = (percent, message) => {
            progressFill.style.width = `${percent}%`;
            statusText.textContent = t(message);
        };

        updateProgress(10, 'Fetching track from Spotify...');

        let currentProgress = 10;
        const progressInterval = setInterval(() => {
            if (currentProgress < 85) {
                currentProgress += Math.random() * 5;
                const messages = [
                    'Matching on YouTube Music...',
                    'Downloading audio...',
                    'Converting to MP3...',
                    'Downloading cover art...'
                ];
                const messageIndex = Math.min(Math.floor(currentProgress / 25), messages.length - 1);
                updateProgress(currentProgress, messages[messageIndex]);
            }
        }, 500);

        let data;
        try {
            data = await useMusicService().Spotify.import(url);
        } finally {
            clearInterval(progressInterval);
        }

        if (data.error) {
            Logger.error(data.error);

            importBtn.disabled = false;
            status.classList.add('hidden');
            progressFill.style.width = '0%';

            const errorMessage = data.error.error || data.error.message || 'Failed to import from Spotify. Please check the URL and try again.';
            Utils.showToast(errorMessage, 'error', 5000);

            return;
        }

        const result = data.value;
        if (!result) return Logger.error('unreachable');

        if (result.already_exists) {
            updateProgress(100, 'Song already in library');
            Utils.showToast(t('"{title}" by {artist} already exists', { title: result.title, artist: result.artist }), 'error', 4000);
            setTimeout(() => {
                status.classList.add('hidden');
                progressFill.style.width = '0%';
                urlInput.value = '';
            }, 1500);
            importBtn.disabled = false;
            return;
        }

        updateProgress(100, `✓ ${t('Imported: {title}', { title: result.title || t('song') })}`);
        setTimeout(() => {
            this.hide();
            window.app?.loadLibrary();
        }, 1500);

        importBtn.disabled = false;
    }

    async importPlaylistFromSpotify() {
        const urlInput = this._spotifyPlaylistInput.value;
        const importBtn = this._spotifyPlaylistImportBtn.value;
        const status = this._spotifyPlaylistStatus.value;
        const statusText = this._spotifyPlaylistStatusText.value;
        const progressFill = this._spotifyPlaylistProgressFill.value;

        const url = urlInput.value.trim();
        if (!url) {
            urlInput.focus();
            return;
        }

        if (await this._tryBackgroundImport('spotify', 'playlist', url)) {
            urlInput.value = '';
            return;
        }

        importBtn.disabled = true;
        status.classList.remove('hidden');
        progressFill.style.width = '0%';

        const updateProgress = (percent, message) => {
            progressFill.style.width = `${percent}%`;
            statusText.textContent = t(message);
        };

        updateProgress(2, 'Checking for conflicts...');

        const conflictMode = await this._resolvePlaylistConflict('spotify', url);
        if (conflictMode === null) {
            importBtn.disabled = false;
            status.classList.add('hidden');
            progressFill.style.width = '0%';
            return;
        }

        updateProgress(5, 'Fetching playlist from Spotify...');

        const data = await useMusicService().Spotify.importPlaylist(url, (event) => {
            updateProgress(event.percent, event.message);
        }, conflictMode);

        if (data.error) {
            Logger.error(data.error);

            importBtn.disabled = false;
            status.classList.add('hidden');
            progressFill.style.width = '0%';

            const errorMessage = data.error.error || data.error.message || 'Failed to import from Spotify. Please check the URL and try again.';
            Utils.showToast(errorMessage, 'error', 5000);

            return;
        }

        const result = data.value;
        if (!result) return Logger.error('unreachable');

        const failedNote = result.failed_count > 0 ? ` ${t('({count} failed)', { count: result.failed_count })}` : '';
        updateProgress(100, `✓ ${t('Imported: {count} songs to "{name}"', { count: result.song_count, name: result.playlist_name })}${failedNote}`);
        setTimeout(() => {
            this.hide();
            window.app?.loadLibrary();
            window.app?.loadPlaylists();
        }, 2000);

        importBtn.disabled = false;
    }

    render() {
        const currentMethod = this.get('current-method');
        const uploadActive = currentMethod === 'upload' ? 'active' : '';
        const youtubeActive = currentMethod === 'youtube' ? 'active' : '';
        const spotifyActive = currentMethod === 'spotify' ? 'active' : '';

        return H.of(Modal,
            I.Note('currentColor', a.slot('header-icon')),
            h.h2(a.slot('header-title'), t('Add Music')),
            h.p(a.slot('header-subtitle'), a.class('modal-subtitle'), t('Import songs to your library')),
            h.div(a.slot('body'), a.class('am-layout'),
                h.nav(a.class('am-rail', 'add-music-methods'), a['aria-label'](t('Add Music')),
                    h.button(this._methodUploadBtn, a.type('button'),
                        a.class('add-music-method', uploadActive),
                        a.dataMethod('upload'),
                        a['aria-pressed'](uploadActive ? 'true' : 'false'),
                        on.click(() => this.switchMethod('upload')),
                        h.span(a.class('method-icon'), I.Upload()),
                        h.span(a.class('method-title'), t('Upload Files'))
                    ),
                    h.button(this._methodYoutubeBtn, a.type('button'),
                        a.class('add-music-method', youtubeActive),
                        a.dataMethod('youtube'),
                        a['aria-pressed'](youtubeActive ? 'true' : 'false'),
                        on.click(() => this.switchMethod('youtube')),
                        h.span(a.class('method-icon', 'youtube'), I.Yt()),
                        h.span(a.class('method-title'), t('YouTube Import'))
                    ),
                    h.button(this._methodSpotifyBtn, a.type('button'),
                        a.class('add-music-method', spotifyActive),
                        a.dataMethod('spotify'),
                        a['aria-pressed'](spotifyActive ? 'true' : 'false'),
                        on.click(() => this.switchMethod('spotify')),
                        h.span(a.class('method-icon', 'spotify'), I.Spotify()),
                        h.span(a.class('method-title'), t('Spotify Import'))
                    )
                ),
                h.div(a.class('am-stage'),
                    // Upload Files pane
                    h.div(this._uploadPane, a.class('add-music-content', uploadActive), a.dataMethod('upload'), a.id('upload-content'),
                        h.div(this._dropzone, a.class('upload-dropzone-modern'), a.id('upload-dropzone'),
                            a.role('button'), a.tabindex('0'),
                            on.click(() => this._onDropzoneClick()),
                            on.keydown((ev) => {
                                if (ev.key === 'Enter' || ev.key === ' ') {
                                    ev.preventDefault();
                                    this._onDropzoneClick();
                                }
                            }),
                            on.dragover((ev) => this._onDragOver(ev)),
                            on.dragleave(() => this._onDragLeave()),
                            on.drop((ev) => this._onDrop(ev)),
                            h.div(a.class('am-dropzone-badge'),
                                I.Upload()
                            ),
                            h.div(a.class('dropzone-text-group'),
                                h.p(a.class('dropzone-title'), t('Drop your audio files here')),
                                h.p(a.class('dropzone-subtitle'),
                                    `${t('or')} `,
                                    h.span(a.class('dropzone-browse'), t('browse')),
                                    ` ${t('to choose files')}`
                                )
                            ),
                            h.div(a.class('dropzone-formats'),
                                h.span(a.class('format-tag'), 'MP3'),
                                h.span(a.class('format-tag'), 'FLAC'),
                                h.span(a.class('format-tag'), 'WAV'),
                                h.span(a.class('format-tag'), 'OGG'),
                                h.span(a.class('format-tag'), 'MKV'),
                            ),
                            h.input(this._fileInput, a.type('file'), a.id('file-upload-input'), a.accept('audio/*,.mkv'), a.multiple(''), a.hidden(''), on.change((ev) => this._onFileChange(ev)))
                        ),
                        h.div(this._uploadProgress, a.class('upload-progress-modern', 'hidden'), a.id('upload-progress'),
                            h.div(a.class('progress-info'),
                                I.Refresh('currentColor', a.class('progress-icon', 'spinning')),
                                h.span(this._uploadStatus, a.id('upload-status'), t('Uploading...'))
                            ),
                            h.div(a.class('progress-bar-modern'),
                                h.div(this._uploadProgressFill, a.class('progress-fill-modern'), a.id('upload-progress-fill'))
                            )
                        )
                    ),

                    // YouTube Import pane
                    h.div(this._youtubePane, a.class('add-music-content', youtubeActive), a.dataMethod('youtube'), a.id('youtube-content'),
                        h.div(a.class('youtube-tabs'), a.role('tablist'),
                            h.button(this._ytSongTab, a.type('button'), a.role('tab'), a['aria-selected']('true'),
                                a.class('youtube-tab', 'youtube-tab-song', 'active'),
                                on.click(() => this.switchYouTubeTab('song')),
                                I.Note(),
                                h.span(a.class('tab-label'), t('Song'))
                            ),
                            h.button(this._ytPlaylistTab, a.type('button'), a.role('tab'), a['aria-selected']('false'),
                                a.class('youtube-tab', 'youtube-tab-playlist'),
                                on.click(() => this.switchYouTubeTab('playlist')),
                                I.ListWithPlay(),
                                h.span(a.class('tab-label'), t('Playlist'))
                            )
                        ),
                        h.div(this._ytSongContent, a.class('youtube-song-content'),
                            h.div(a.class('youtube-input-wrapper'),
                                h.div(a.class('youtube-input-field'),
                                    I.Share('currentColor', a.class('input-icon-svg')),
                                    h.input(this._youtubeInput, a.type('text'), a.id('youtube-url-input'), a.placeholder(t('Paste YouTube or YouTube Music URL...')), on.keydown((ev) => this._onYouTubeKeyPress(ev)))
                                ),
                                h.button(this._youtubeImportBtn, a.type('button'), a.class('btn', 'btn-primary', 'youtube-import-btn'), a.id('youtube-import-btn'), on.click(() => this.importFromYouTube()),
                                    I.Import(),
                                    h.span(t('Import'))
                                )
                            ),
                            h.div(a.class('youtube-tips'),
                                h.div(a.class('tip-item'),
                                    I.Info(),
                                    h.span(t('Supports YouTube and YouTube Music URLs'))
                                )
                            ),
                            h.div(this._youtubeStatus, a.class('youtube-status-modern', 'hidden'), a.id('youtube-status'),
                                h.div(a.class('status-card'),
                                    h.div(a.class('status-icon'),
                                        I.Refresh('currentColor', a.class('spinning'))
                                    ),
                                    h.div(a.class('status-info'),
                                        h.span(this._youtubeStatusText, a.class('status-title'), a.id('youtube-status-text'), t('Importing from YouTube...')),
                                        h.div(a.class('progress-bar-modern'),
                                            h.div(this._youtubeProgressFill, a.class('progress-fill-modern'), a.id('youtube-progress-fill'))
                                        )
                                    )
                                )
                            )
                        ),
                        h.div(this._ytPlaylistContent, a.class('youtube-playlist-content', 'hidden'),
                            h.div(a.class('youtube-input-wrapper'),
                                h.div(a.class('youtube-input-field'),
                                    I.Share('currentColor', a.class('input-icon-svg')),
                                    h.input(this._playlistInput, a.type('text'), a.id('playlist-url-input'), a.placeholder(t('Paste YouTube Music playlist URL...')), on.keydown((ev) => this._onPlaylistKeyPress(ev)))
                                ),
                                h.button(this._playlistImportBtn, a.type('button'), a.class('btn', 'btn-primary', 'youtube-import-btn'), a.id('playlist-import-btn'), on.click(() => this.importPlaylistFromYouTube()),
                                    I.Import(),
                                    h.span(t('Import Playlist'))
                                )
                            ),
                            h.div(a.class('youtube-tips'),
                                h.div(a.class('tip-item'),
                                    I.Info(),
                                    h.span(t('Creates a new playlist with all songs from the YouTube Music playlist'))
                                )
                            ),
                            h.div(this._playlistStatus, a.class('youtube-status-modern', 'hidden'), a.id('playlist-status'),
                                h.div(a.class('status-card'),
                                    h.div(a.class('status-icon'),
                                        I.Refresh('currentColor', a.class('spinning'))
                                    ),
                                    h.div(a.class('status-info'),
                                        h.span(this._playlistStatusText, a.class('status-title'), a.id('playlist-status-text'), t('Importing playlist...')),
                                        h.div(a.class('progress-bar-modern'),
                                            h.div(this._playlistProgressFill, a.class('progress-fill-modern'), a.id('playlist-progress-fill'))
                                        )
                                    )
                                )
                            )
                        ),
                        this._bgToggleRow(this._youtubeBgToggle, 'youtube-bg-toggle'),
                        this._rightsNotice()
                    ),

                    // Spotify Import pane
                    h.div(this._spotifyPane, a.class('add-music-content', spotifyActive), a.dataMethod('spotify'), a.id('spotify-content'),
                        h.div(a.class('youtube-tabs'), a.role('tablist'),
                            h.button(this._spSongTab, a.type('button'), a.role('tab'), a['aria-selected']('true'),
                                a.class('youtube-tab', 'spotify-tab-song', 'active'),
                                on.click(() => this.switchSpotifyTab('song')),
                                I.Note(),
                                h.span(a.class('tab-label'), t('Song'))
                            ),
                            h.button(this._spPlaylistTab, a.type('button'), a.role('tab'), a['aria-selected']('false'),
                                a.class('youtube-tab', 'spotify-tab-playlist'),
                                on.click(() => this.switchSpotifyTab('playlist')),
                                I.ListWithPlay(),
                                h.span(a.class('tab-label'), t('Playlist'))
                            )
                        ),
                        h.div(this._spSongContent, a.class('spotify-song-content'),
                            h.div(a.class('youtube-input-wrapper'),
                                h.div(a.class('youtube-input-field'),
                                    I.Share('currentColor', a.class('input-icon-svg')),
                                    h.input(this._spotifySongInput, a.type('text'), a.id('spotify-song-url-input'), a.placeholder(t('Paste Spotify track URL...')), on.keydown((ev) => this._onSpotifySongKeyPress(ev)))
                                ),
                                h.button(this._spotifySongImportBtn, a.type('button'), a.class('btn', 'btn-primary', 'youtube-import-btn'), a.id('spotify-song-import-btn'), on.click(() => this.importFromSpotify()),
                                    I.Import(),
                                    h.span(t('Import'))
                                )
                            ),
                            h.div(a.class('youtube-tips'),
                                h.div(a.class('tip-item'),
                                    I.Info(),
                                    h.span(t('Imports a single song by matching it on YouTube Music'))
                                )
                            ),
                            h.div(this._spotifySongStatus, a.class('youtube-status-modern', 'hidden'), a.id('spotify-song-status'),
                                h.div(a.class('status-card'),
                                    h.div(a.class('status-icon'),
                                        I.Refresh('currentColor', a.class('spinning'))
                                    ),
                                    h.div(a.class('status-info'),
                                        h.span(this._spotifySongStatusText, a.class('status-title'), a.id('spotify-song-status-text'), t('Importing from Spotify...')),
                                        h.div(a.class('progress-bar-modern'),
                                            h.div(this._spotifySongProgressFill, a.class('progress-fill-modern'), a.id('spotify-song-progress-fill'))
                                        )
                                    )
                                )
                            )
                        ),
                        h.div(this._spPlaylistContent, a.class('spotify-playlist-content', 'hidden'),
                            h.div(a.class('youtube-input-wrapper'),
                                h.div(a.class('youtube-input-field'),
                                    I.Share('currentColor', a.class('input-icon-svg')),
                                    h.input(this._spotifyPlaylistInput, a.type('text'), a.id('spotify-playlist-url-input'), a.placeholder(t('Paste Spotify playlist URL...')), on.keydown((ev) => this._onSpotifyPlaylistKeyPress(ev)))
                                ),
                                h.button(this._spotifyPlaylistImportBtn, a.type('button'), a.class('btn', 'btn-primary', 'youtube-import-btn'), a.id('spotify-playlist-import-btn'), on.click(() => this.importPlaylistFromSpotify()),
                                    I.Import(),
                                    h.span(t('Import Playlist'))
                                )
                            ),
                            h.div(a.class('youtube-tips'),
                                h.div(a.class('tip-item'),
                                    I.Info(),
                                    h.span(t('Creates a new playlist with all songs from the Spotify playlist'))
                                )
                            ),
                            h.div(this._spotifyPlaylistStatus, a.class('youtube-status-modern', 'hidden'), a.id('spotify-playlist-status'),
                                h.div(a.class('status-card'),
                                    h.div(a.class('status-icon'),
                                        I.Refresh('currentColor', a.class('spinning'))
                                    ),
                                    h.div(a.class('status-info'),
                                        h.span(this._spotifyPlaylistStatusText, a.class('status-title'), a.id('spotify-playlist-status-text'), t('Importing playlist...')),
                                        h.div(a.class('progress-bar-modern'),
                                            h.div(this._spotifyPlaylistProgressFill, a.class('progress-fill-modern'), a.id('spotify-playlist-progress-fill'))
                                        )
                                    )
                                )
                            )
                        ),
                        this._bgToggleRow(this._spotifyBgToggle, 'spotify-bg-toggle'),
                        this._rightsNotice()
                    )
                )
            )
        );
    }

    _bgToggleRow(ref, id) {
        return h.label(a.class('bg-import-toggle'),
            h.span(a.class('bg-import-toggle-text'),
                h.span(a.class('bg-import-toggle-title'), t('Process in background')),
                h.span(a.class('bg-import-toggle-hint'), t('Queue this import as a job — track it in Settings → Jobs'))
            ),
            h.span(a.class('toggle-switch', 'am-toggle'),
                h.input(ref, a.type('checkbox'), a.id(id), a.class('bg-import-checkbox'), a.checked('')),
                h.span(a.class('toggle-slider'))
            )
        );
    }

    _rightsNotice() {
        return h.div(a.class('import-rights-notice'),
            h.div(a.class('tip-item'),
                I.Info(),
                h.span(t('Only import music you own or have permission to download. You are responsible for complying with copyright law and the source platform’s terms.'))
            )
        );
    }
};

customElements.define(AddMusicModal.componentName, AddMusicModal);