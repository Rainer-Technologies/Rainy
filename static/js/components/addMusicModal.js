import { Logger } from "../helper/logger.js";
import { Utils } from "../modules/utils.js";
import { useMusicService } from "../services/music.js";
import { useImportJobsService } from "../services/importJobs.js";
import { I } from "./icon.js";
import { a, Component, H, h, on, p, Ref, useRef } from "./index.js";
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
        /** @type {Ref<HTMLButtonElement>} */
        this._spAccountTab = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spSongContent = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spPlaylistContent = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spAccountContent = useRef(null);

        // Ephemeral Spotify account quick-import refs (never persisted)
        /** @type {Ref<HTMLDivElement>} */
        this._spConnectView = useRef(null);
        /** @type {Ref<HTMLInputElement>} */
        this._spCookieInput = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._spConnectBtn = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spPickerView = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spProfileAvatar = useRef(null);
        /** @type {Ref<HTMLSpanElement>} */
        this._spProfileName = useRef(null);
        /** @type {Ref<HTMLSpanElement>} */
        this._spProfileMeta = useRef(null);
        /** @type {Ref<HTMLInputElement>} */
        this._spFilterInput = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spPlaylistList = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._spSelectAllBtn = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._spImportSelectedBtn = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spAccountStatus = useRef(null);
        /** @type {Ref<HTMLSpanElement>} */
        this._spAccountStatusText = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._spAccountProgressFill = useRef(null);

        // In-memory only: cleared whenever the user disconnects or closes the modal.
        this._spDc = '';
        this._spProfile = null;
        this._spPlaylists = [];
        this._spSelectedIds = new Set();
        this._spFilterQuery = '';
        this._spBusy = false;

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
            const tabs = [
                ['song', this._spSongTab, this._spSongContent],
                ['playlist', this._spPlaylistTab, this._spPlaylistContent],
                ['account', this._spAccountTab, this._spAccountContent],
            ];
            for (const [name, tabBtn, content] of tabs) {
                const active = name === tabName;
                if (tabBtn.value) {
                    tabBtn.value.classList.toggle('active', active);
                    tabBtn.value.setAttribute('aria-selected', active ? 'true' : 'false');
                }
                content.value?.classList.toggle('hidden', !active);
            }
        });
    }

    show() {
        this._clearSpotifyAccountSession();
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
        this._clearSpotifyAccountSession();
        this.root.hide();
    }

    _clearSpotifyAccountSession() {
        this._spDc = '';
        this._spProfile = null;
        this._spPlaylists = [];
        this._spSelectedIds.clear();
        this._spFilterQuery = '';
        this._spBusy = false;
        if (this._spCookieInput.value) this._spCookieInput.value.value = '';
        if (this._spFilterInput.value) this._spFilterInput.value.value = '';
        if (this._spConnectBtn.value) this._spConnectBtn.value.disabled = false;
        if (this._spImportSelectedBtn.value) this._spImportSelectedBtn.value.disabled = true;
        this._spAccountStatus.value?.classList.add('hidden');
        if (this._spAccountProgressFill.value) this._spAccountProgressFill.value.style.width = '0%';
        this._spConnectView.value?.classList.remove('hidden');
        this._spPickerView.value?.classList.add('hidden');
        if (this._spPlaylistList.value) this._spPlaylistList.value.textContent = '';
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

    _onSpotifyCookieKeyDown = (e) => {
        if (e.key === 'Enter') {
            this.connectSpotifyAccount();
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

        return this._promptPlaylistConflict(pre.value.playlist_name);
    }

    _promptPlaylistConflict(name, subtitleOverride = null) {
        return new Promise((resolve) => {
            const subtitle = subtitleOverride || t('“{name}” is already in your library', { name });
            const overlay = h.div(a.class('modal-overlay'),
                h.div(a.class('modal-content', 'am-conflict-modal'),
                    h.div(a.class('modal-header'),
                        h.div(a.class('modal-header-info'),
                            h.div(a.class('modal-icon'), I.Note()),
                            h.div(a.class('modal-header-title'),
                                h.h2(t('Playlist already exists')),
                                h.p(a.class('modal-subtitle'), subtitle)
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

    async connectSpotifyAccount() {
        const input = this._spCookieInput.value;
        const btn = this._spConnectBtn.value;
        if (!input || !btn || this._spBusy) return;

        const spDc = input.value.trim();
        if (!spDc) {
            input.focus();
            return;
        }

        this._spBusy = true;
        btn.disabled = true;
        const status = this._spAccountStatus.value;
        const statusText = this._spAccountStatusText.value;
        const progressFill = this._spAccountProgressFill.value;
        status?.classList.remove('hidden');
        if (progressFill) progressFill.style.width = '35%';
        if (statusText) statusText.textContent = t('Loading your Spotify playlists...');

        let data;
        try {
            data = await useMusicService().Spotify.fetchAccountPlaylists(spDc);
        } finally {
            this._spBusy = false;
            btn.disabled = false;
            status?.classList.add('hidden');
            if (progressFill) progressFill.style.width = '0%';
        }

        if (data.error) {
            Logger.error(data.error);
            const msg = data.error.error || data.error.message || t('Could not load playlists from Spotify. Check your sp_dc cookie.');
            Utils.showToast(msg, 'error', 5000);
            return;
        }

        const payload = data.value;
        if (!payload) return;

        this._spDc = spDc;
        input.value = ''; // clear visible input immediately; cookie lives only in memory while open
        this._spProfile = payload.profile || {};
        this._spPlaylists = Array.isArray(payload.playlists) ? payload.playlists : [];
        this._spSelectedIds.clear();
        this._spFilterQuery = '';
        if (this._spFilterInput.value) this._spFilterInput.value.value = '';

        this._renderSpotifyAccountHeader();
        this._renderSpotifyPlaylistList();
        this._spConnectView.value?.classList.add('hidden');
        this._spPickerView.value?.classList.remove('hidden');
    }

    disconnectSpotifyAccount() {
        this._clearSpotifyAccountSession();
    }

    _renderSpotifyAccountHeader() {
        const avatarEl = this._spProfileAvatar.value;
        const nameEl = this._spProfileName.value;
        const metaEl = this._spProfileMeta.value;
        const profile = this._spProfile || {};
        const displayName = profile.display_name || profile.username || 'Spotify';

        if (nameEl) nameEl.textContent = displayName;
        if (metaEl) {
            metaEl.textContent = t('{count} playlists', { count: this._spPlaylists.length });
        }
        if (avatarEl) {
            avatarEl.textContent = '';
            const url = typeof profile.avatar_url === 'string' && profile.avatar_url.startsWith('https://')
                ? profile.avatar_url
                : '';
            if (url) {
                const img = h.img(
                    a.src(url),
                    a.alt(displayName),
                    a.referrerpolicy('no-referrer'),
                    on.error(() => {
                        avatarEl.textContent = displayName.charAt(0).toUpperCase();
                    })
                );
                avatarEl.appendChild(img);
            } else {
                avatarEl.textContent = displayName.charAt(0).toUpperCase();
            }
        }
    }

    _getFilteredSpotifyPlaylists() {
        const q = (this._spFilterQuery || '').trim().toLowerCase();
        if (!q) return this._spPlaylists;
        return this._spPlaylists.filter((pl) => {
            const name = (pl.name || '').toLowerCase();
            const owner = (pl.owner || '').toLowerCase();
            return name.includes(q) || owner.includes(q);
        });
    }

    _renderSpotifyPlaylistList() {
        const listEl = this._spPlaylistList.value;
        if (!listEl) return;
        listEl.textContent = '';

        const filtered = this._getFilteredSpotifyPlaylists();
        if (filtered.length === 0) {
            listEl.appendChild(
                h.div(a.class('am-sp-empty'),
                    this._spPlaylists.length === 0
                        ? t('No playlists found in this Spotify account.')
                        : t('No playlists match your filter.')
                )
            );
            this._updateSpotifySelectionFooter();
            return;
        }

        for (const pl of filtered) {
            const selected = this._spSelectedIds.has(pl.id);
            const coverUrl = typeof pl.cover_url === 'string' && pl.cover_url.startsWith('https://')
                ? pl.cover_url
                : '';

            const thumb = h.div(a.class('am-sp-thumb', pl.is_liked ? 'is-liked' : ''));
            if (pl.is_liked) {
                thumb.appendChild(I.Heart());
            } else if (coverUrl) {
                thumb.appendChild(h.img(
                    a.src(coverUrl),
                    a.alt(''),
                    a.loading('lazy'),
                    a.referrerpolicy('no-referrer'),
                    on.error((ev) => {
                        ev.target.remove();
                        thumb.appendChild(I.Note());
                    })
                ));
            } else {
                thumb.appendChild(I.Note());
            }

            const metaParts = [];
            if (pl.is_liked && typeof pl.track_count === 'number') {
                metaParts.push(t('{count} tracks', { count: pl.track_count }));
            } else if (pl.owner) {
                metaParts.push(pl.owner);
            }

            const row = h.button(a.type('button'),
                a.class('am-sp-row', selected ? 'selected' : ''),
                a['aria-pressed'](selected ? 'true' : 'false'),
                on.click(() => this._toggleSpotifyPlaylist(pl.id, row)),
                h.span(a.class('am-sp-check'), I.Check()),
                thumb,
                h.span(a.class('am-sp-row-info'),
                    h.span(a.class('am-sp-row-name'), pl.name),
                    metaParts.length > 0
                        ? h.span(a.class('am-sp-row-meta'), metaParts.join(' · '))
                        : null
                ),
                pl.exists_in_rainy
                    ? h.span(a.class('am-sp-badge'), t('In Rainy'))
                    : null
            );
            listEl.appendChild(row);
        }

        this._updateSpotifySelectionFooter();
    }

    _toggleSpotifyPlaylist(id, rowEl) {
        if (this._spBusy) return;
        const next = !this._spSelectedIds.has(id);
        if (next) this._spSelectedIds.add(id);
        else this._spSelectedIds.delete(id);
        rowEl.classList.toggle('selected', next);
        rowEl.setAttribute('aria-pressed', next ? 'true' : 'false');
        this._updateSpotifySelectionFooter();
    }

    _toggleSelectAllSpotifyPlaylists() {
        if (this._spBusy) return;
        const visible = this._getFilteredSpotifyPlaylists();
        if (!visible.length) return;
        const allSelected = visible.every((pl) => this._spSelectedIds.has(pl.id));
        if (allSelected) {
            for (const pl of visible) this._spSelectedIds.delete(pl.id);
        } else {
            for (const pl of visible) this._spSelectedIds.add(pl.id);
        }
        this._renderSpotifyPlaylistList();
    }

    _updateSpotifySelectionFooter() {
        const count = this._spSelectedIds.size;
        const importBtn = this._spImportSelectedBtn.value;
        const selectAllBtn = this._spSelectAllBtn.value;
        const visible = this._getFilteredSpotifyPlaylists();

        if (selectAllBtn) {
            const allSelected = visible.length > 0 && visible.every((pl) => this._spSelectedIds.has(pl.id));
            selectAllBtn.textContent = allSelected ? t('Clear selection') : t('Select all');
            selectAllBtn.disabled = visible.length === 0 || this._spBusy;
        }
        if (importBtn) {
            importBtn.disabled = count === 0 || this._spBusy;
            const label = importBtn.querySelector('.am-sp-import-label');
            if (label) {
                label.textContent = count > 0
                    ? t('Import ({count})', { count })
                    : t('Import');
            }
        }
    }

    async importSelectedSpotifyPlaylists() {
        if (this._spBusy || !this._spDc || this._spSelectedIds.size === 0) return;

        const selected = this._spPlaylists.filter((pl) => this._spSelectedIds.has(pl.id));
        if (!selected.length) return;

        const useBackground = !!(this._spotifyBgToggle.value && this._spotifyBgToggle.value.checked);

        if (!useBackground && selected.length > 1) {
            Utils.showToast(
                t('Enable "Process in background" to import multiple playlists at once'),
                'error',
                5000
            );
            return;
        }

        // Resolve name collisions cleanly before hitting Spotify for tracks.
        const collisions = selected.filter((pl) => pl.exists_in_rainy);
        let sharedConflictMode;
        if (collisions.length === 1) {
            sharedConflictMode = await this._promptPlaylistConflict(collisions[0].name);
            if (sharedConflictMode === null) return;
        } else if (collisions.length > 1) {
            sharedConflictMode = await this._promptPlaylistConflict(
                collisions[0].name,
                t('{count} selected playlists already exist in your library', { count: collisions.length })
            );
            if (sharedConflictMode === null) return;
        }

        const payloadList = selected.map((pl) => ({
            id: pl.id,
            name: pl.name,
            ...(pl.exists_in_rainy && sharedConflictMode ? { conflict_mode: sharedConflictMode } : {}),
        }));

        this._spBusy = true;
        this._updateSpotifySelectionFooter();

        const status = this._spAccountStatus.value;
        const statusText = this._spAccountStatusText.value;
        const progressFill = this._spAccountProgressFill.value;
        status?.classList.remove('hidden');
        if (progressFill) progressFill.style.width = useBackground ? '35%' : '5%';
        if (statusText) {
            statusText.textContent = useBackground
                ? t('Fetching tracks and queuing imports...')
                : t('Fetching playlist from Spotify...');
        }

        let data;
        try {
            data = await useMusicService().Spotify.importAccountPlaylists(
                this._spDc,
                payloadList,
                {
                    background: useBackground,
                    onProgress: (ev) => {
                        if (progressFill && typeof ev.percent === 'number') {
                            progressFill.style.width = `${ev.percent}%`;
                        }
                        if (statusText && ev.message) {
                            statusText.textContent = t(ev.message);
                        }
                    },
                }
            );
        } finally {
            this._spBusy = false;
            this._updateSpotifySelectionFooter();
        }

        if (data.error) {
            Logger.error(data.error);
            status?.classList.add('hidden');
            if (progressFill) progressFill.style.width = '0%';
            const errMsg = data.error.error || data.error.message || t('Failed to import from Spotify.');
            Utils.showToast(errMsg, 'error', 5000);
            return;
        }

        if (useBackground) {
            const res = data.value || {};
            const queuedCount = Array.isArray(res.queued) ? res.queued.length : 0;
            const failedCount = Array.isArray(res.failed) ? res.failed.length : 0;
            if (progressFill) progressFill.style.width = '100%';
            const msg = queuedCount === 1
                ? t('Import queued — track it in Settings → Jobs')
                : t('Queued {count} playlists — track them in Settings → Jobs', { count: queuedCount });
            if (statusText) statusText.textContent = `✓ ${msg}`;
            Utils.showToast(
                failedCount > 0 ? `${msg} (${t('{count} failed', { count: failedCount })})` : msg,
                'success',
                4500
            );
            setTimeout(() => this.hide(), 900);
            return;
        }

        const result = data.value;
        if (!result) return;
        const failedNote = result.failed_count > 0 ? ` ${t('({count} failed)', { count: result.failed_count })}` : '';
        if (progressFill) progressFill.style.width = '100%';
        if (statusText) {
            statusText.textContent = `✓ ${t('Imported: {count} songs to "{name}"', { count: result.song_count, name: result.playlist_name })}${failedNote}`;
        }
        setTimeout(() => {
            this.hide();
            window.app?.loadLibrary();
            window.app?.loadPlaylists();
        }, 1800);
    }

    render() {
        const currentMethod = this.get('current-method');
        const uploadActive = currentMethod === 'upload' ? 'active' : '';
        const youtubeActive = currentMethod === 'youtube' ? 'active' : '';
        const spotifyActive = currentMethod === 'spotify' ? 'active' : '';

        return H.of(Modal,
            p.onHide(() => this._clearSpotifyAccountSession()),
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
                            ),
                            h.button(this._spAccountTab, a.type('button'), a.role('tab'), a['aria-selected']('false'),
                                a.class('youtube-tab', 'spotify-tab-account'),
                                on.click(() => this.switchSpotifyTab('account')),
                                I.User(),
                                h.span(a.class('tab-label'), t('My Playlists'))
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
                                    h.span(
                                        t('Creates a new playlist with all songs from the Spotify playlist'),
                                        ' · ',
                                        h.button(a.type('button'), a.class('am-link-btn'),
                                            on.click(() => this.switchSpotifyTab('account')),
                                            t('Private playlist?')
                                        )
                                    )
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
                        h.div(this._spAccountContent, a.class('spotify-account-content', 'hidden'),
                            // Step 1: Ephemeral cookie connect
                            h.div(this._spConnectView, a.class('am-sp-connect'),
                                h.p(a.class('am-sp-intro'),
                                    t('Connect temporarily with your Spotify sp_dc cookie to browse private playlists and Liked Songs. It is never saved.')
                                ),
                                h.div(a.class('youtube-input-wrapper'),
                                    h.div(a.class('youtube-input-field'),
                                        I.User('currentColor', a.class('input-icon-svg')),
                                        h.input(this._spCookieInput, a.type('password'), a.id('spotify-spdc-input'),
                                            a.autocomplete('off'), a.spellcheck('false'),
                                            a.placeholder(t('Paste sp_dc cookie...')),
                                            on.keydown((ev) => this._onSpotifyCookieKeyDown(ev)))
                                    ),
                                    h.button(this._spConnectBtn, a.type('button'), a.class('btn', 'btn-primary', 'youtube-import-btn'),
                                        a.id('spotify-account-connect-btn'),
                                        on.click(() => this.connectSpotifyAccount()),
                                        I.Spotify(),
                                        h.span(t('Load playlists'))
                                    )
                                ),
                                h.details(a.class('am-sp-help'),
                                    h.summary(a.class('am-sp-help-summary'),
                                        I.Info(),
                                        h.span(t('How do I get my sp_dc cookie?')),
                                        I.ArrowHeadDown('currentColor', a.class('am-sp-help-chevron'))
                                    ),
                                    h.ol(a.class('am-sp-help-steps'),
                                        h.li(t('Open open.spotify.com and sign in to your account.')),
                                        h.li(t('Press F12 to open DevTools, then open Application (Chrome/Edge) or Storage (Firefox).')),
                                        h.li(t('Expand Cookies → https://open.spotify.com and find sp_dc.')),
                                        h.li(t('Copy its Value and paste it above.'))
                                    )
                                )
                            ),
                            // Step 2: Playlist picker (only visible while connected)
                            h.div(this._spPickerView, a.class('am-sp-picker', 'hidden'),
                                h.div(a.class('am-sp-account-bar'),
                                    h.div(this._spProfileAvatar, a.class('am-sp-avatar')),
                                    h.div(a.class('am-sp-account-info'),
                                        h.span(this._spProfileName, a.class('am-sp-account-name')),
                                        h.span(this._spProfileMeta, a.class('am-sp-account-meta'))
                                    ),
                                    h.button(a.type('button'), a.class('am-sp-disconnect-btn'),
                                        on.click(() => this.disconnectSpotifyAccount()),
                                        I.SignOut(),
                                        h.span(t('Disconnect'))
                                    )
                                ),
                                h.div(a.class('am-sp-filter'),
                                    I.Magnifier('currentColor', a.class('am-sp-filter-icon')),
                                    h.input(this._spFilterInput, a.type('search'), a.id('spotify-playlist-filter'),
                                        a.placeholder(t('Filter playlists...')),
                                        on.input((ev) => {
                                            this._spFilterQuery = ev.target.value || '';
                                            this._renderSpotifyPlaylistList();
                                        }))
                                ),
                                h.div(this._spPlaylistList, a.class('am-sp-list'), a.id('spotify-account-list')),
                                h.div(a.class('am-sp-footer'),
                                    h.button(this._spSelectAllBtn, a.type('button'), a.class('am-link-btn'),
                                        on.click(() => this._toggleSelectAllSpotifyPlaylists()),
                                        t('Select all')
                                    ),
                                    h.button(this._spImportSelectedBtn, a.type('button'),
                                        a.class('btn', 'btn-primary', 'am-sp-import-btn'),
                                        a.id('spotify-account-import-btn'),
                                        a.disabled(''),
                                        on.click(() => this.importSelectedSpotifyPlaylists()),
                                        I.Import(),
                                        h.span(a.class('am-sp-import-label'), t('Import'))
                                    )
                                )
                            ),
                            h.div(this._spAccountStatus, a.class('youtube-status-modern', 'hidden'), a.id('spotify-account-status'),
                                h.div(a.class('status-card'),
                                    h.div(a.class('status-icon'),
                                        I.Refresh('currentColor', a.class('spinning'))
                                    ),
                                    h.div(a.class('status-info'),
                                        h.span(this._spAccountStatusText, a.class('status-title'), a.id('spotify-account-status-text'), t('Loading your Spotify playlists...')),
                                        h.div(a.class('progress-bar-modern'),
                                            h.div(this._spAccountProgressFill, a.class('progress-fill-modern'), a.id('spotify-account-progress-fill'))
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