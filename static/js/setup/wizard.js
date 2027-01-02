/**
 * First-run setup, as a rainy night by the window.
 *
 * The page is a fogged pane (glass.js). Each step writes something on it with
 * a finger, adds a player to the music (soundtrack.js) and clears the fog a
 * little. At the end a wheel turns while Rainy gets to know the songs; then the
 * glass clears, the whole piece is playing and Rainy opens.
 *
 * Without WebGL, sound or animation (prefers-reduced-motion) it is the same
 * form, step by step.
 */
import { I } from "../components/icon.js";
import { a, Component, H, h, on, p, useRef } from "../components/index.js";
import { Logger } from "../helper/logger.js";
import { getLanguage, LANGUAGES, onLanguageChange, setLanguage, t, translateDom } from "../i18n/index.js";
import { useScanService } from "../services/scan.js";
import { useSetupService } from "../services/setup.js";
import { Estimate, roughly } from "./estimate.js";
import { Glass } from "./glass.js";
import { DOODLES } from "./handwriting.js";
import { Soundtrack } from "./soundtrack.js";
import { Wheel } from "./wheel.js";

/** fog: how fogged the glass is on the step. open: how much of the music gets through. */
const STEPS = [
    { id: 'language', label: 'Language', level: 1, fog: 0.97, open: 0.20 },
    { id: 'soundcheck', label: 'Soundcheck', level: 2, fog: 0.93, open: 0.34 },
    { id: 'music', label: 'Music', level: 3, fog: 0.88, open: 0.48 },
    { id: 'account', label: 'Account', level: 4, fog: 0.84, open: 0.62 },
    { id: 'look', label: 'Look', level: 5, fog: 0.62, open: 0.76 },
    { id: 'play', label: 'Play', level: 5, fog: 0.66, open: 0.84 },
];
const LAST = STEPS.length - 1;

/** What the finger writes in each language. */
const GREETINGS = { en: 'hello', ca: 'bones!', es: 'hola', pl: 'cześć' };

const RAINY_BLUE = '#3d7dc4';
const COLOURS = [
    { name: 'Rainy blue', value: RAINY_BLUE },
    { name: 'Drizzle', value: '#2fa9bd' },
    { name: 'Wet moss', value: '#47a377' },
    { name: 'Streetlight', value: '#d98f2b' },
    { name: 'Tail lights', value: '#dd5548' },
    { name: 'Neon sign', value: '#de5b98' },
    { name: 'Last bus', value: '#8a70dc' },
    { name: 'Moonlight', value: '#8ea3bd' },
];

/** What Rainy does with the songs once it has them (GET /api/music/processing). */
const TASKS = [
    { id: 'covers', label: 'Covers' },
    { id: 'analysis', label: 'Tempo and genre' },
    { id: 'lyrics', label: 'Lyrics' },
    { id: 'lightshows', label: 'Light shows' },
];

const MIN_PASSWORD = 8;
const MAX_PASSWORD_BYTES = 72;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** An element with a translated text: index.js translates it again when the language changes. */
const words = (tag, text, ...rest) => h[tag](a['data-i18n'](), ...rest, text);

export class SetupWizard extends Component {
    static componentName = 'rainy-setup';

    created() {
        this.set('step', -1);           // -1: the opening screen
        this.set('reached', -1);
        this.set('sound', false);
        this.set('colour', RAINY_BLUE);
        this.set('no-anime', document.documentElement.classList.contains('no-anime'));
        this.set('folder', null);       // { path, songs, complete, writable } once checked
        this.set('stage', 'form');      // form, working, done

        for (const ref of ['canvas', 'writing', 'intro', 'panel', 'deck', 'deckTitle', 'deckStep', 'sound', 'live',
            'checks', 'recheck', 'path', 'suggested', 'browser', 'browserPath', 'browserList', 'browse', 'folderStatus', 'scan',
            'username', 'email', 'password', 'reveal', 'colourName', 'customColour', 'summary', 'playError', 'playForm',
            'working', 'wheel', 'workingTitle', 'workingText', 'workingHint', 'tasks', 'enter', 'doodleHint']) {
            this[`_${ref}`] = useRef(null);
        }
        this._forms = STEPS.map(() => useRef(null));
        this._stepButtons = STEPS.map(() => useRef(null));
        this._swatches = COLOURS.map(() => useRef(null));
        this._service = useSetupService();
        this.music = new Soundtrack();

        this.watch('step', (_path, from, to) => this._showStep(from, to));
        this.watch('folder', () => this._showFolder());
        this.watch('colour', () => this._showColour());
        this.watch('no-anime', (_path, _old, value) => this.get('app')?.applyNoAnime(value));
        this.watch('sound', () => this._showSound());
        this.watch('stage', () => this._showStage());
    }

    connectedCallback() {
        super.connectedCallback();
        if (this._opened) return;
        this._opened = true;
        translateDom(this);
        this._stopLanguage = onLanguageChange(() => this._refreshWords());
        // The app's own shortcuts (search, play…) have nothing to act on yet:
        // no key pressed here, or on nothing in particular, gets to them.
        this.addEventListener('keydown', (e) => {
            e.stopPropagation();
            // Enter goes on from any step, also from those with nothing to type.
            if (e.key === 'Enter' && e.target.matches('.setup-step-head h2')) e.target.closest('form').requestSubmit();
        });
        this._onStrayKey = (e) => {
            if (this.contains(e.target)) return;
            e.stopPropagation();
            if (e.key === 'Enter') this._begin();
        };
        window.addEventListener('keydown', this._onStrayKey, true);

        this.glass = new Glass(this._canvas.value, {
            still: reducedMotion(),
            onDraw: () => this._doodleHint.value?.classList.add('is-done'),
        });
        this.root.classList.toggle('no-glass', !this.glass.ok);
        this.glass.setWritingArea(this._writing.value);
        this.glass.onFrame = () => this._followMusic();
        this.music.prepare();
        this._watchStepEnds();
        this._showColour();
        this._showSound();
        setTimeout(() => this.glass.write('Rainy', { size: 260, under: t('Your music, your server.') }), 350);
        this._scheduleCar();
    }

    destroyed() {
        this._stopLanguage?.();
        this._ends?.disconnect();
        window.removeEventListener('keydown', this._onStrayKey, true);
        clearTimeout(this._carTimer);
        clearTimeout(this._folderTimer);
        this.glass?.destroy();
        this.music.stop(0.2);
    }

    // ------------------------------------------------------------- the scene

    _write(text, size = 170) {
        this.glass?.write(text, { size });
    }

    /** Lights and drops move with what is sounding. */
    _followMusic() {
        for (const event of this.music.due()) {
            if (event.type === 'beat') this.glass.pulse(event.strong ? 1 : 0.4);
            if (event.type === 'note') {
                // Higher notes land higher and further to the right.
                const up = (event.note - 66) / 26;
                this.glass.plop(0.42 + up * 0.5 + (Math.random() - 0.5) * 0.1, 0.78 - up * 0.6, 3.5 + Math.random() * 3);
            }
        }
    }

    _scheduleCar() {
        if (reducedMotion()) return;
        this._carTimer = setTimeout(() => {
            if (!document.hidden) this.glass.passCar();
            this._scheduleCar();
        }, 13000 + Math.random() * 14000);
    }

    _announce(text) {
        if (this._live.value) this._live.value.textContent = text;
    }

    // ------------------------------------------------------------- steps

    /** Know whether the step goes on under its buttons (see .setup-actions). */
    _watchStepEnds() {
        const deck = this._deck.value.offsetHeight;
        this._ends = new IntersectionObserver((entries) => {
            for (const { target, isIntersecting } of entries) {
                const form = target.parentElement;
                form.classList.toggle('has-more', !isIntersecting && !form.hidden);
            }
        }, { rootMargin: `0px 0px -${deck}px 0px` });
        for (const form of this._forms) this._ends.observe(form.value.querySelector('.setup-step-end'));
    }

    _begin() {
        if (this.get('step') >= 0) return;
        this._setSound(true);
        this._intro.value.classList.add('is-leaving');
        this.root.classList.add('is-open');
        setTimeout(() => { this._intro.value.hidden = true; }, reducedMotion() ? 0 : 500);
        this.set('step', 0);
        this.glass.passCar();
    }

    _go(step) {
        if (this.get('stage') !== 'form') return;
        const from = this.get('step');
        if (step === from || step < 0 || step > LAST) return;
        this.music.turn(step > from);
        this.set('step', step);
    }

    _showStep(from, to) {
        const step = STEPS[to];
        this.set('reached', Math.max(this.get('reached'), to));
        this._panel.value.hidden = false;
        this._panel.value.dataset.direction = to >= from ? 'forward' : 'back';

        this._forms.forEach((form, i) => { form.value.hidden = i !== to; });
        this._panel.value.scrollTop = 0;
        // At once: the writing is laid out around where things are now.
        window.scrollTo({ top: 0, behavior: 'instant' });
        this._stepButtons.forEach((button, i) => {
            const el = button.value;
            el.disabled = i > this.get('reached');
            el.classList.toggle('is-done', i < to);
            if (i === to) el.setAttribute('aria-current', 'step');
            else el.removeAttribute('aria-current');
        });
        this._showDeck();

        this.music.setLevel(Math.max(this.music.level, step.level));
        this.music.setOpenness(step.open);
        this.glass.setFog(step.fog);
        this._writeForStep(step.id);

        if (step.id === 'soundcheck') this._runChecks();
        if (step.id === 'music') this._openMusicStep();
        if (step.id === 'play') this._showSummary();
        this._focusStep(to);
    }

    _writeForStep(id) {
        const { songs = 0 } = this.get('folder') || {};
        const name = this._username.value.value.trim();
        switch (id) {
        case 'language': return this._write(GREETINGS[getLanguage()] || GREETINGS.en, 210);
        case 'soundcheck': return this._write('1, 2, 3', 190);
        case 'music': return this._write(songs ? `${songs} ${DOODLES.note}` : DOODLES.note, 190);
        case 'account': return this._write(name || DOODLES.smile, 180);
        case 'look': return this._write(DOODLES.cloud, 230);
        default: return this._write(name, 180);
        }
    }

    /** To the first thing to fill in. On touch screens to the heading, or the keyboard would cover the step. */
    _focusStep(index) {
        const form = this._forms[index].value;
        const field = form.querySelector('input:checked, input.form-input');
        const touch = window.matchMedia('(pointer: coarse)').matches;
        const target = (!touch && field) || form.querySelector('h2');
        setTimeout(() => target?.focus({ preventScroll: true }), 60);
    }

    _showDeck() {
        const index = this.get('step');
        if (index < 0) return;
        this._deckTitle.value.textContent = t(STEPS[index].label);
        this._deckStep.value.textContent = t('Step {step} of {total}', { step: index + 1, total: STEPS.length });
    }

    /** What t() wrote by hand, again in the new language. */
    _refreshWords() {
        this._showDeck();
        this._showSound();
        this._showFolder();
        this._showColour();
        if (this._lastChecks) this._fillChecks(this._lastChecks);
        if (this.get('step') === LAST) this._showSummary();
    }

    // ------------------------------------------------------------- sound

    _setSound(enabled) {
        if (enabled && !this.music.started) this.music.start();
        this.music.setMuted(!enabled);
        this.set('sound', enabled && this.music.started);
    }

    _showSound() {
        const enabled = this.get('sound');
        const button = this._sound.value;
        if (!button) return;
        button.setAttribute('aria-pressed', String(enabled));
        button.setAttribute('aria-label', t('Sound'));
        button.title = enabled ? t('Turn sound off') : t('Turn sound on');
        button.classList.toggle('is-off', !enabled);
    }

    // ------------------------------------------------------------- language

    async _pickLanguage(code) {
        this.music.key();
        this._write(GREETINGS[code], 210);
        await setLanguage(code);
    }

    // ------------------------------------------------------------- soundcheck

    /** @returns {{ title: string, state: 'ok' | 'note' | 'warn', text: string }[]} */
    _describeChecks(checks) {
        const runtimes = { deno: 'Deno', node: 'Node.js', bun: 'Bun' };
        const runtime = runtimes[checks.js_runtime];
        return [
            {
                title: t('Database'),
                state: 'ok',
                text: checks.database === 'sqlite' ? t('SQLite, in a single file') : 'MySQL',
            },
            checks.ffmpeg
                ? { title: 'ffmpeg', state: 'ok', text: t('Installed') }
                : { title: 'ffmpeg', state: 'warn', text: t('Not found. Install it to import and analyse songs, then restart Rainy.') },
            checks.ytdlp && runtime
                ? { title: t('YouTube imports'), state: 'ok', text: `yt-dlp ${checks.ytdlp}, ${runtime}` }
                : {
                    title: t('YouTube imports'), state: 'warn',
                    text: checks.ytdlp
                        ? t('They need Deno, Node.js or Bun on the server.')
                        : t('yt-dlp is not installed.'),
                },
            checks.gpu
                ? { title: t('Song analysis'), state: 'ok', text: checks.gpu }
                : { title: t('Song analysis'), state: 'note', text: t('On the processor. It works, only slower than with an NVIDIA graphics card.') },
            checks.lastfm
                ? { title: 'Last.fm', state: 'ok', text: t('Connected') }
                : { title: 'Last.fm', state: 'note', text: t('Optional. Set LASTFM_API_KEY in .env for better genres and similar artists.') },
        ];
    }

    _checkRow({ title, state, text }) {
        const icon = { ok: I.Check, note: I.Info, warn: I.Bolt }[state];
        const label = { ok: t('Ready'), note: t('Optional'), warn: t('Needs attention') }[state];
        return h.li(a.class('setup-check', `is-${state}`),
            h.span(a.class('setup-check-mark'), a.role('img'), a['aria-label'](label), icon()),
            h.div(h.strong(title), h.span(text))
        );
    }

    _fillChecks(checks) {
        this._checks.value.replaceChildren(...this._describeChecks(checks).map((row) => this._checkRow(row)));
    }

    /** One line after another, each with its note: the band plugging in. */
    async _runChecks(again = false) {
        if (this._lastChecks && !again) return this._fillChecks(this._lastChecks);
        const run = this._checksRun = (this._checksRun || 0) + 1;
        this._recheck.value.disabled = true;
        const list = this._checks.value;
        list.replaceChildren(words('li', 'Checking the server…', a.class('setup-check is-waiting')));
        translateDom(list);
        const [result] = await Promise.all([this._service.checks(), pause(reducedMotion() ? 0 : 500)]);
        if (run !== this._checksRun) return;
        this._recheck.value.disabled = false;
        if (result.error) {
            this.music.knock();
            list.replaceChildren(this._checkRow({
                title: t('Server'), state: 'warn', text: t('Could not check the server. You can go on with the setup.'),
            }));
            return;
        }
        this._lastChecks = result.value;
        const rows = this._describeChecks(result.value);
        const lines = rows.map((row) => this._checkRow(row));
        for (const line of lines) line.classList.add('is-coming');
        list.replaceChildren(...lines);
        for (const [i, line] of lines.entries()) {
            line.classList.remove('is-coming');
            this.music.rise(i, rows[i].state !== 'warn');
            if (!reducedMotion()) await pause(260);
            // Left and came back, or changed the language: it is already filled in.
            if (run !== this._checksRun || !line.isConnected) return;
        }
        const warnings = rows.filter((r) => r.state === 'warn');
        this._announce(warnings.length ? warnings.map((r) => `${r.title}: ${r.text}`).join(' ') : t('Everything is ready.'));
    }

    // ------------------------------------------------------------- music

    async _openMusicStep() {
        if (this._musicOpened) return;
        this._musicOpened = true;
        const { value } = await this._service.folders('');
        const suggested = value?.suggested || [];
        this._suggested.value.replaceChildren(...suggested.map((path) =>
            h.button(a.type('button'), a.class('setup-chip'), on.click(() => this._pickFolder(path)), path)));
        if (suggested.length && !this._path.value.value) this._pickFolder(suggested[0]);
    }

    _pickFolder(path) {
        this._path.value.value = path;
        this._checkFolder();
    }

    _onPathInput() {
        this.music.key();
        this.set('folder', null);
        clearTimeout(this._folderTimer);
        this._folderTimer = setTimeout(() => this._checkFolder(), 500);
    }

    /** @returns {Promise<boolean>} whether the folder can be used */
    async _checkFolder() {
        clearTimeout(this._folderTimer);
        const path = this._path.value.value.trim();
        const check = this._folderCheck = (this._folderCheck || 0) + 1;
        if (!path) {
            this._folderError = null;
            this.set('folder', null);
            this._showFolder();
            return false;
        }
        this._folderError = null;
        this._folderBusy = true;
        this._showFolder();
        const result = await this._service.checkFolder(path);
        if (check !== this._folderCheck) return false;
        this._folderBusy = false;
        if (result.error) {
            this._folderError = result.error.error || 'Connection error. Please try again.';
            this.set('folder', null);
            this._showFolder();
            this._writeForStep(STEPS[this.get('step')].id);
            return false;
        }
        this.set('folder', { ...result.value, path });
        this._writeForStep(STEPS[this.get('step')].id);
        if (result.value.songs) this.music.rise(4);
        return true;
    }

    _showFolder() {
        const status = this._folderStatus.value;
        const folder = this.get('folder');
        const input = this._path.value;
        if (!status) return;
        input.setAttribute('aria-invalid', String(!!this._folderError));
        status.className = 'setup-folder-status';
        this._scan.value.closest('.setup-option').hidden = !folder?.songs;
        for (const chip of this._suggested.value.children) chip.hidden = chip.textContent === input.value.trim();
        if (this._folderError) {
            status.classList.add('is-error');
            status.textContent = t(this._folderError);
        } else if (this._folderBusy) {
            status.textContent = t('Looking for songs…');
        } else if (!folder) {
            status.textContent = t('Full path to your music folder');
        } else {
            status.classList.add('is-ok');
            const found = !folder.songs ? t('No songs here yet. What you upload or import will be saved in this folder.')
                : folder.complete ? t('{count} songs in this folder', { count: folder.songs })
                    : t('More than {count} songs in this folder', { count: folder.songs });
            status.textContent = folder.writable ? found
                : `${found} ${t('Rainy can play them but has no permission to save new ones here.')}`;
        }
    }

    async _toggleBrowser() {
        const { value: panel } = this._browser;
        panel.hidden = !panel.hidden;
        this._browse.value.setAttribute('aria-expanded', String(!panel.hidden));
        if (!panel.hidden) await this._openFolder(this.get('folder')?.path || '');
    }

    async _openFolder(path) {
        const result = await this._service.folders(path);
        if (result.error) {
            if (path) return this._openFolder('');
            this._browserList.value.replaceChildren(h.li(a.class('setup-browser-empty'), t(result.error.error)));
            return;
        }
        const { path: here, parent, folders } = result.value;
        this._browserPath.value.textContent = here || t('This server');
        const row = (label, target, kind = '') => h.li(
            h.button(a.type('button'), a.class(kind), on.click(() => this._browseTo(target)), I.ArrowHeadRight(), h.span(label)));
        const rows = folders.map((f) => row(f.name, f.path));
        if (parent !== null) rows.unshift(row(t('Parent folder'), parent, 'is-up'));
        if (!folders.length) rows.push(h.li(a.class('setup-browser-empty'), t('No folders inside this one.')));
        this._browserList.value.replaceChildren(...rows);
        this._browserList.value.scrollTop = 0;
    }

    /** Opening a folder also picks it: there is no second button to find. */
    async _browseTo(path) {
        this.music.key();
        await this._openFolder(path);
        this._browserList.value.querySelector('button')?.focus({ preventScroll: true });
        if (path) this._pickFolder(path);
    }

    async _submitMusic() {
        const path = this._path.value.value.trim();
        if (this.get('folder')?.path === path && path) return this._go(3);
        if (!path) this._folderError = 'Choose the folder that has your music, or where it should be saved.';
        if (path && await this._checkFolder()) return this._go(3);
        this._showFolder();
        this.music.knock();
        this._path.value.focus();
    }

    // ------------------------------------------------------------- account

    _fieldError(ref, message) {
        const field = ref.value.closest('.form-group');
        const box = field.querySelector('.setup-field-error');
        box.textContent = message ? t(message) : '';
        box.hidden = !message;
        // The error says what the hint did.
        const hint = field.querySelector('.form-hint');
        if (hint) hint.hidden = !!message;
        ref.value.setAttribute('aria-invalid', String(!!message));
    }

    _accountErrors() {
        const password = this._password.value.value;
        return [
            [this._username, this._username.value.value.trim() ? '' : 'Choose a name for your account.'],
            [this._email, this._email.value.value.trim() && this._email.value.checkValidity() ? '' : 'Write a valid email address.'],
            [this._password, password.length < MIN_PASSWORD ? 'Password must be at least 8 characters'
                : new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES ? 'Password must be at most 72 bytes' : ''],
        ];
    }

    /** @returns {boolean} whether the account can be created as written */
    _checkAccount() {
        const errors = this._accountErrors();
        for (const [ref, message] of errors) this._fieldError(ref, message);
        const first = errors.find(([, message]) => message);
        first?.[0].value.focus();
        return !first;
    }

    _submitAccount() {
        if (this._checkAccount()) this._go(4);
        else this.music.knock();
    }

    _onAccountInput(ref) {
        this.music.key();
        if (ref.value.getAttribute('aria-invalid') === 'true') {
            const [, message] = this._accountErrors().find(([r]) => r === ref);
            if (!message) this._fieldError(ref, '');
        }
        if (ref === this._username) this._writeForStep('account');
    }

    _toggleReveal() {
        const input = this._password.value;
        const shown = input.type === 'password';
        input.type = shown ? 'text' : 'password';
        this._reveal.value.textContent = shown ? t('Hide') : t('Show');
        this._reveal.value.setAttribute('aria-pressed', String(shown));
        input.focus();
    }

    // ------------------------------------------------------------- look

    _pickColour(value, index = 0) {
        this.set('colour', value);
        this.music.rise(index);
    }

    _showColour() {
        const colour = this.get('colour');
        // Rainy's own blue is "no colour of my own": a theme can bring another.
        this.get('app')?.applyAccent(colour === RAINY_BLUE ? null : colour);
        this.glass?.setAccent(colour);
        const preset = COLOURS.find((c) => c.value === colour);
        if (!this._colourName.value) return;
        this._colourName.value.textContent = preset ? t(preset.name) : t('Your own colour');
        COLOURS.forEach((c, i) => { this._swatches[i].value.checked = c.value === colour; });
        this._customColour.value.closest('.setup-swatch').classList.toggle('is-picked', !preset);
        if (!preset) this._customColour.value.value = colour;
    }

    // ------------------------------------------------------------- play

    _showSummary() {
        const folder = this.get('folder');
        const row = (step, term, value) => h.div(h.dt(term), h.dd(value),
            h.button(a.type('button'), a.class('setup-link'), a['aria-label'](`${t('Edit')}: ${term}`),
                on.click(() => this._go(step)), t('Edit')));
        const songs = !folder?.songs ? '' : folder.complete ? t('{count} songs', { count: folder.songs })
            : t('More than {count} songs', { count: folder.songs });
        this._summary.value.replaceChildren(
            row(0, t('Language'), LANGUAGES.find((l) => l.code === getLanguage())?.name ?? ''),
            row(2, t('Music'), [folder?.path ?? '', songs].filter(Boolean).join(' · ')),
            row(3, t('Account'), `${this._username.value.value.trim()} · ${this._email.value.value.trim()}`),
            row(4, t('Look'), this._colourName.value.textContent),
        );
    }

    async _play() {
        if (this.get('stage') !== 'form') return;
        // Steps can be reopened from the deck: make sure they still hold.
        if (!this.get('folder')) return this._go(2);
        if (this._accountErrors().some(([, message]) => message)) {
            this._go(3);
            return setTimeout(() => this._checkAccount(), 100);
        }
        this.set('stage', 'working');
        this.music.press();
        const name = this._username.value.value.trim();
        const colour = this.get('colour');
        const result = await this._service.complete({
            username: name,
            email: this._email.value.value.trim(),
            password: this._password.value.value,
            musicPath: this.get('folder').path,
            language: getLanguage(),
            noAnime: this.get('no-anime'),
            themeColor: colour === RAINY_BLUE ? null : colour,
        });
        if (result.error) {
            Logger.error('Setup error:', result.error);
            this.set('stage', 'form');
            this.music.knock();
            this._playError.value.textContent = t(result.error.error || 'Connection error. Please try again.');
            this._playError.value.hidden = false;
            return;
        }
        this._password.value.value = '';
        if (this.get('folder').songs && this._scan.value.checked) await this._scanLibrary();
        else this._finished(t('Everything is ready.'));
    }

    _showStage() {
        const stage = this.get('stage');
        this._playForm.value.hidden = stage !== 'form';
        this._working.value.hidden = stage === 'form';
        this._playError.value.hidden = true;
        this._stepButtons.forEach((b, i) => { b.value.disabled = stage !== 'form' || i > this.get('reached'); });
        if (stage !== 'working') return;
        this._pageTitle = document.title;
        this._workingTitle.value.textContent = t('Creating your account…');
        this._workingText.value.textContent = '';
        this._enter.value.hidden = true;
        this._workingTitle.value.focus({ preventScroll: true });
    }

    /** Index the folder, then wait with the user while Rainy gets to know the songs. */
    async _scanLibrary() {
        const { songs } = this.get('folder');
        const scans = useScanService();
        this._workingTitle.value.textContent = t('Adding your songs…');
        this._workingText.value.textContent = '';
        this._offerToEnter(false);

        let answer = null;
        scans.quick().then((result) => { answer = result; });
        for (;;) {
            await pause(900);
            if (this._entering) return;
            const { value } = await scans.status();
            const done = value?.library_total ?? 0;
            const status = value?.scan?.status;
            if (status === 'completed') return this._waitForLibrary(done);
            // The request can be cut short (a proxy's time limit) while the scan goes on.
            if (status === 'failed' || (answer?.error && status !== 'running')) {
                return this._finished(t('The songs could not be added. Try again in Settings → Maintenance.'), false);
            }
            this._workingText.value.textContent = t('{done} of {count} songs', { done, count: songs });
        }
    }

    /**
     * The server has queued covers, analysis, lyrics and light shows on its
     * own: show how they are going. It can take from minutes to hours, and
     * none of it needs this page, so the way in is always open.
     */
    async _waitForLibrary(songs) {
        const scans = useScanService();
        const estimate = new Estimate();
        const added = t('{count} songs in your library.', { count: songs });
        this._workingTitle.value.textContent = t('Getting your library ready');
        this._workingHint.value.hidden = false;
        let missed = 0;
        for (;;) {
            const { value } = await scans.processing();
            if (this._entering) return;
            if (!value) {
                missed += 1;
                // It goes on without us: nothing to worry the user with.
                if (missed >= 5) return this._finished(added);
            } else {
                missed = 0;
                this._showProcessing(value, estimate.update(value.tasks, performance.now() / 1000));
                if (!value.active) {
                    const all = Object.values(value.tasks).every(({ done, total }) => done >= total);
                    return this._finished(all ? added
                        : `${added} ${t('Some could not be completed. You can try again in Settings → Jobs.')}`);
                }
            }
            await pause(2000);
            if (this._entering) return;
        }
    }

    _showProcessing({ tasks, current }, { share, seconds }) {
        this._wheel.value.set('progress', share);
        document.title = `${Math.min(99, Math.floor(share * 100))} % · Rainy`;
        const left = roughly(seconds);
        this._workingText.value.textContent = !left ? t('Working out how long it will take…')
            : left.unit === 'soon' ? t('Less than two minutes left')
                : left.unit === 'minutes' ? t('About {count} minutes left', left) : t('About {count} hours left', left);
        this._tasks.value.replaceChildren(...TASKS.map(({ id, label }) => {
            const { done, total, active } = tasks[id];
            return h.li(a.class(active ? 'is-active' : done >= total ? 'is-done' : ''),
                h.span(t(label)), h.span(a.class('setup-task-count'), `${done} / ${total}`), I.Check());
        }));
        this._writeSong(current);
    }

    /** The song Rainy is listening to, on the window, giving each time to be read. */
    _writeSong(title) {
        const now = performance.now();
        if (!title || title === this._songWritten || now - (this._songWrittenAt ?? -Infinity) < 6000) return;
        this._songWritten = title;
        this._songWrittenAt = now;
        this._write(title, 150);
    }

    /** While it works the way in is the quiet option; when it is done, the only one. */
    _offerToEnter(ready) {
        const button = this._enter.value;
        button.hidden = false;
        button.textContent = ready ? t('Enter Rainy') : t('Enter now');
        button.classList.toggle('btn-primary', ready);
        button.classList.toggle('btn-secondary', !ready);
    }

    _finished(text, good = true) {
        const name = this._username.value.value.trim();
        document.title = this._pageTitle;
        this._wheel.value.set('done', good);
        if (!good) this._wheel.value.set('progress', 0);
        for (const button of this._stepButtons) button.value.classList.add('is-done');
        this._workingTitle.value.textContent = t('Ready, {name}', { name });
        this._workingText.value.textContent = text;
        this._workingHint.value.hidden = true;
        this._tasks.value.replaceChildren();
        this._offerToEnter(true);
        this._enter.value.focus({ preventScroll: true });
        this._announce(text);
        this._write(name, 180);
        this.set('stage', 'done');
        if (good) this.music.rise(7);
        else this.music.knock();
    }

    /** The fog goes, the whole song comes through, and the app opens. */
    async _enterRainy() {
        if (this._entering) return;
        this._entering = true;
        this.music.setOpenness(1);
        this.music.finale();
        this.glass.setFog(0);
        this._write('');
        this.root.classList.add('is-leaving');
        // Shows the boot splash on the way in, as on any later visit.
        try { localStorage.setItem('rainy-authed', '1'); } catch (e) { /* ignore */ }
        if (!reducedMotion()) await pause(this.get('sound') ? 3000 : 1900);
        this.music.stop(0.6);
        if (this.get('sound')) await pause(500);
        window.location.reload();
    }

    // ------------------------------------------------------------- render

    _step(index, onSubmit, ...content) {
        return h.form(this._forms[index], a.class('setup-step'), a.novalidate(), a.hidden(), a['aria-labelledby'](`setup-title-${index}`),
            on.submit((e) => { e.preventDefault(); onSubmit(); }), ...content, h.span(a.class('setup-step-end')));
    }

    _heading(index, title, text) {
        return h.header(a.class('setup-step-head'),
            words('h2', title, a.id(`setup-title-${index}`), a.tabindex(-1)),
            words('p', text));
    }

    _actions(index, label = 'Continue') {
        return h.div(a.class('setup-actions'),
            index > 0
                ? words('button', 'Back', a.type('button'), a.class('btn btn-secondary'), on.click(() => this._go(index - 1)))
                : null,
            words('button', label, a.type('submit'), a.class('btn btn-primary')));
    }

    _field(ref, id, label, hint, ...input) {
        return h.div(a.class('form-group'),
            words('label', label, a.class('form-label'), a.for(id)),
            ...input,
            hint ? words('span', hint, a.class('form-hint'), a.id(`${id}-hint`)) : null,
            h.span(a.class('setup-field-error'), a.id(`${id}-error`), a.role('alert'), a.hidden()));
    }

    _input(ref, id, type, placeholder, autocomplete, ...rest) {
        return h.input(ref, a.id(id), a.type(type), a.name(id), a.class('form-input'), a.autocomplete(autocomplete),
            a.placeholder(placeholder), a['data-i18n-attr']('placeholder'), a['aria-describedby'](`${id}-hint ${id}-error`), ...rest);
    }

    _languageStep() {
        return this._step(0, () => this._go(1),
            this._heading(0, 'Choose your language', 'Every user can pick their own later, in Settings.'),
            h.div(a.class('setup-languages'), a.role('radiogroup'), a['aria-labelledby']('setup-title-0'),
                ...LANGUAGES.map(({ code, name }) => {
                    const input = h.input(a.type('radio'), a.name('setup-language'), a.value(code), on.change(() => this._pickLanguage(code)));
                    input.checked = code === getLanguage();
                    return h.label(a.class('setup-language'), a.lang(code), input, h.span(name), I.Check());
                })),
            this._actions(0));
    }

    _soundcheckStep() {
        return this._step(1, () => this._go(2),
            this._heading(1, 'Soundcheck', 'What this server has to play, import and analyse your music.'),
            h.ul(this._checks, a.class('setup-checks')),
            words('button', 'Check again', this._recheck, a.type('button'), a.class('setup-link'), on.click(() => this._runChecks(true))),
            this._actions(1));
    }

    _musicStep() {
        const scan = h.input(this._scan, a.type('checkbox'), a.id('setup-scan'));
        scan.checked = true;
        return this._step(2, () => this._submitMusic(),
            this._heading(2, 'Where is your music?', 'A folder on the server. Your files stay where they are.'),
            h.div(a.class('form-group'),
                words('label', 'Music folder', a.class('form-label'), a.for('setup-music-path')),
                h.div(a.class('setup-path'),
                    h.input(this._path, a.id('setup-music-path'), a.type('text'), a.class('form-input'), a.autocomplete('off'),
                        a.spellcheck('false'), a.autocapitalize('off'), a.placeholder('C:\\Music or /home/user/music'), a['data-i18n-attr']('placeholder'),
                        a['aria-describedby']('setup-folder-status'), on.input(() => this._onPathInput())),
                    words('button', 'Browse folders', this._browse, a.type('button'), a.class('btn btn-secondary'), a['aria-expanded']('false'),
                        a['aria-controls']('setup-browser'), on.click(() => this._toggleBrowser()))),
                h.p(this._folderStatus, a.id('setup-folder-status'), a.class('setup-folder-status'), a.role('status')),
                h.div(this._suggested, a.class('setup-chips'))),
            h.div(this._browser, a.id('setup-browser'), a.class('setup-browser'), a.hidden(),
                h.p(this._browserPath, a.class('setup-browser-path')),
                h.ul(this._browserList)),
            h.label(a.class('setup-option'), a.for('setup-scan'), a.hidden(),
                h.span(words('strong', 'Add these songs when I finish'), words('small', 'You can also do it later, in Settings → Maintenance.')),
                h.span(a.class('toggle-switch'), scan, h.span(a.class('toggle-slider')))),
            this._actions(2));
    }

    _accountStep() {
        return this._step(3, () => this._submitAccount(),
            this._heading(3, 'Create your account', 'You will be the administrator of this server.'),
            this._field(this._username, 'setup-username', 'Username', null,
                this._input(this._username, 'setup-username', 'text', 'Enter your username', 'username', a.maxlength(50), on.input(() => this._onAccountInput(this._username)))),
            this._field(this._email, 'setup-email', 'Email', null,
                this._input(this._email, 'setup-email', 'email', 'Enter your email', 'email', on.input(() => this._onAccountInput(this._email)))),
            this._field(this._password, 'setup-password', 'Password', 'Must be at least 8 characters',
                h.div(a.class('setup-password'),
                    this._input(this._password, 'setup-password', 'password', 'Create a password', 'new-password', on.input(() => this._onAccountInput(this._password))),
                    words('button', 'Show', this._reveal, a.type('button'), a.class('setup-link'), a['aria-pressed']('false'), on.click(() => this._toggleReveal())))),
            this._actions(3));
    }

    _lookStep() {
        const logo = (noAnime, src, name) => {
            const input = h.input(a.type('radio'), a.name('setup-logo'), on.change(() => {
                this.set('no-anime', noAnime);
                this.music.key();
            }));
            input.checked = this.get('no-anime') === noAnime;
            return h.label(a.class('setup-logo-choice'), input, h.img(a.src(src), a.alt(''), a.width(72), a.height(72)), words('span', name));
        };
        return this._step(4, () => this._go(5),
            this._heading(4, 'Make it yours', 'Pick a colour and the city lights up with it.'),
            h.fieldset(a.class('setup-fieldset'),
                h.legend(a.class('form-label'), words('span', 'Colour')),
                h.div(a.class('setup-swatches'),
                    ...COLOURS.map(({ name, value }, i) => h.label(a.class('setup-swatch'), a.style(`--swatch: ${value}`),
                        h.input(this._swatches[i], a.type('radio'), a.name('setup-colour'), a['aria-label'](name), a['data-i18n-attr']('aria-label'),
                            on.change(() => this._pickColour(value, i))))),
                    h.label(a.class('setup-swatch is-custom'),
                        h.input(this._customColour, a.type('color'), a.value(RAINY_BLUE), a['aria-label']('Your own colour'), a['data-i18n-attr']('aria-label'),
                            on.input((e) => this._pickColour(e.target.value.toLowerCase(), 5))), I.Plus())),
                h.p(this._colourName, a.class('setup-colour-name'))),
            h.fieldset(a.class('setup-fieldset'),
                h.legend(a.class('form-label'), words('span', 'Logo')),
                h.div(a.class('setup-logos'),
                    logo(false, '/icons/icon-192.png', 'Rainy'),
                    logo(true, '/icons/rainy-cloud-192.png', 'No anime, just a cloud'))),
            this._actions(4));
    }

    _playStep() {
        return this._step(5, () => this._play(),
            h.div(this._playForm, a.class('setup-play'),
                this._heading(5, 'Ready to play', 'Check that everything is right. You can change it later in Settings.'),
                h.dl(this._summary, a.class('setup-summary')),
                h.p(this._playError, a.class('setup-field-error'), a.role('alert'), a.hidden()),
                h.div(a.class('setup-actions'),
                    words('button', 'Back', a.type('button'), a.class('btn btn-secondary'), on.click(() => this._go(4))),
                    words('button', 'Press play', a.type('submit'), a.class('btn btn-primary')))),
            h.div(this._working, a.class('setup-working'), a.hidden(),
                H.of(Wheel, this._wheel),
                h.h2(this._workingTitle, a.tabindex(-1)),
                h.p(this._workingText),
                h.ul(this._tasks, a.class('setup-tasks')),
                words('p', "You don't have to wait: if you go in, it carries on in the background.", this._workingHint,
                    a.class('setup-working-hint'), a.hidden()),
                h.button(this._enter, a.type('button'), a.class('btn'), a.hidden(), on.click(() => this._enterRainy()))));
    }

    _deckBar() {
        return h.footer(this._deck, a.class('setup-deck'),
            h.div(a.class('setup-deck-logo'),
                h.img(a.class('logo-anime'), a.src('/icons/rainy-cutout-192.png'), a.alt('')),
                h.img(a.class('logo-cloud'), a.src('/icons/rainy-cloud-192.png'), a.alt(''))),
            h.div(a.class('setup-deck-title'), h.strong(this._deckTitle), h.span(this._deckStep)),
            h.nav(a['aria-label']('Setup steps'), a['data-i18n-attr']('aria-label'),
                h.ol(...STEPS.map((step, i) => h.li(
                    h.button(this._stepButtons[i], a.type('button'), a.disabled(), on.click(() => this._go(i)), words('span', step.label)))))),
            h.button(this._sound, a.type('button'), a.class('icon-btn setup-sound'), on.click(() => this._setSound(!this.get('sound'))), I.VolumeFull()));
    }

    render() {
        return h.div(a.class('setup-scene'),
            h.canvas(this._canvas, a.class('setup-glass'), a['aria-hidden']('true')),
            h.div(a.class('setup-layout'),
                h.section(this._panel, a.class('setup-panel'), a.hidden(),
                    this._languageStep(), this._soundcheckStep(), this._musicStep(),
                    this._accountStep(), this._lookStep(), this._playStep()),
                h.div(this._writing, a.class('setup-writing'), a['aria-hidden']('true'))),
            h.section(this._intro, a.class('setup-intro'),
                h.h1('Rainy'),
                words('p', 'Your music, your server.', a.class('setup-motto')),
                words('button', 'Start', a.type('button'), a.class('btn btn-primary'), on.click(() => this._begin())),
                words('p', 'The window is fogged up. Go on, draw on it.', this._doodleHint, a.class('setup-doodle-hint'))),
            this._deckBar(),
            h.div(this._live, a.class('setup-live'), a['aria-live']('polite')));
    }
}

customElements.define(SetupWizard.componentName, SetupWizard);
