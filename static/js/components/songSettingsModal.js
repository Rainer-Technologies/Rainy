import { useContext } from "../helper/context.js";
import { Logger } from "../helper/logger.js";
import { useLightshowService } from "../services/lightshow.js";
import { useLyricsService } from "../services/lyrics.js";
import { useEnrichmentService } from "../services/enrichment.js";
import { I } from "./icon.js";
import { a, Component, H, h, on, p, Ref, useRef } from "./index.js";
import { Modal } from "./modal.js";
import { t } from "../i18n/index.js";
import { oklch, wheelToOklchHue } from "../lightshow/palette.js";

/** 'chorus' -> 'Chorus', translated (light show section names). */
const sectionName = (label) => t(label.charAt(0).toUpperCase() + label.slice(1));
const SECTION_LABELS = ['intro', 'verse', 'build', 'chorus', 'drop', 'breakdown', 'outro'];
const GENRE_OPTIONS = [
    ['', 'Auto (Detected)'],
    ['edm', 'EDM'],
    ['pop', 'Pop'],
    ['rock', 'Rock'],
    ['hiphop', 'Hip-hop'],
    ['latin', 'Latin'],
    ['chill', 'Chill'],
    ['orchestral', 'Orchestral'],
];
const PALETTE_MODES = [
    ['', 'Account Default'],
    ['key', 'Musical Key'],
    ['cover', 'Album Cover'],
    ['hybrid', 'Cover + Key'],
];
const CUE_TYPES = [
    ['drop', 'Drop'],
    ['impact', 'Impact'],
    ['riser', 'Riser'],
    ['stop', 'Blackout'],
];

const fmtTime = (sec) => {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const rem = Math.floor(s % 60);
    return `${m}:${String(rem).padStart(2, '0')}`;
};

const parseTime = (str) => {
    const raw = String(str || '').trim();
    if (!raw) return null;
    if (raw.includes(':')) {
        const [m, s] = raw.split(':');
        const mv = Number(m), sv = Number(s);
        if (!Number.isFinite(mv) || !Number.isFinite(sv) || mv < 0 || sv < 0) return null;
        return mv * 60 + sv;
    }
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? v : null;
};

const hueCss = (wheelDeg) => {
    const rgb = oklch(0.72, 0.22, wheelToOklchHue(wheelDeg));
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
};

/**
 * @typedef {Object} SongModel
 * @property {number} id
 * @property {string} title
 * @property {string} artist
 */

export class SongSettingsModal extends Component {
    static componentName = 'rainy-song-settings-modal';

    created() {
        /** @type {Ref<HTMLDivElement>} */
        this._cover = useRef(null);
        /** @type {Ref<HTMLSpanElement>} */
        this._songName = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._navLightshow = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._navLyrics = useRef(null);
        /** @type {Ref<HTMLButtonElement>} */
        this._navMetadata = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._paneLightshow = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._paneLyrics = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._paneMetadata = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._lightshowList = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._lyricsList = useRef(null);
        /** @type {Ref<HTMLDivElement>} */
        this._metadataList = useRef(null);

        this._pollToken = 0;
        this._lightshowPoll = null;
        this._enrichPollTimers = new Map();

        this.set('current-song', null, { silent: true });
        this.set('active-tab', 'lightshow', { silent: true });

        this.watch('active-tab', (_path, _oldValue, tab) => {
            const tabs = [
                ['lightshow', this._navLightshow, this._paneLightshow],
                ['lyrics', this._navLyrics, this._paneLyrics],
                ['metadata', this._navMetadata, this._paneMetadata],
            ];
            for(const [name, nav, pane] of tabs) {
                const active = tab === name;
                nav.value.classList.toggle('active', active);
                pane.value.classList.toggle('active', active);
            }
        });
    }

    /**
     * @param {SongModel} song
     */
    show(song) {
        this._stopPolls();
        this.root.show();
        this.set('current-song', song);
        this._renderCover(song);
        if(this._songName.value) this._songName.value.textContent = `${song.title} \u2014 ${song.artist}`;

        this._renderLightshow();
        this._renderLyrics();
        this._renderMetadata();
    }

    hide() {
        this._stopPolls();
        this.root.hide();
    }

    destroyed() {
        this._stopPolls();
    }

    _stopPolls() {
        clearTimeout(this._lightshowPoll);
        this._lightshowPoll = null;
        this._pollToken = (this._pollToken || 0) + 1;
        if(this._enrichPollTimers) {
            for(const [timer, resolve] of this._enrichPollTimers) {
                clearTimeout(timer);
                resolve();
            }
            this._enrichPollTimers.clear();
        }
    }

    _isPollActive(pollToken, songId) {
        if(pollToken !== this._pollToken || !this.isConnected || this.root?.get?.('hidden')) return false;
        const current = this.get('current-song');
        return !!current && current.id === songId;
    }

    _sleepPoll(ms) {
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this._enrichPollTimers?.delete(timer);
                resolve();
            }, ms);
            this._enrichPollTimers.set(timer, resolve);
        });
    }

    /**
     * @param {SongModel} song
     */
    _renderCover(song) {
        const holder = this._cover.value;
        if(!holder) return;
        Array.from(holder.children).forEach(el => el.remove());

        /** @type {import('../app.js').RainyApp?} */
        const app = useContext().get('app');
        const full = app && app.songs ? app.songs.find(s => s.id == song.id) : null;
        const path = (app && app.coverOverride && app.coverOverride[song.id]) || (full && full.cover_path);

        if(path) {
            const bust = app && app.coverVersion && app.coverVersion[song.id] ? `?t=${app.coverVersion[song.id]}` : '';
            const img = h.img(a.src(`/api/music/cover/${encodeURIComponent(path)}${bust}`), a.alt('cover'));
            img.addEventListener('error', () => {
                img.remove();
                holder.append(I.Note());
            });
            holder.append(img);
        } else {
            holder.append(I.Note());
        }
    }

    /**
     * Section map as a proportional, colour-coded strip with drop markers.
     * Segments are clickable to edit that section's label or pinned hue.
     * @param {{ duration: number, sections: Array<{t0:number,t1:number,label:string,pinHue?:number}>, events: Array<{t:number,type:string,user?:boolean}> }} show
     * @param {number} [selectedIdx]
     * @param {(idx: number) => void} [onSelect]
     */
    _renderTimeline(show, selectedIdx = -1, onSelect = null) {
        const total = show.duration || (show.sections.length ? show.sections[show.sections.length - 1].t1 : 1);
        const strip = h.div(a.class('ss-timeline'));
        show.sections.forEach((sec, i) => {
            const cls = ['ss-tl-seg', `ss-tl-${sec.label}`];
            if (i === selectedIdx) cls.push('selected');
            if (onSelect) cls.push('interactive');
            const seg = h.div(a.class(...cls));
            seg.style.flexGrow = String(Math.max(0.001, sec.t1 - sec.t0));
            seg.style.animationDelay = `${i * 25}ms`;
            if (Number.isFinite(sec.pinHue)) {
                seg.style.boxShadow = `inset 0 -3px 0 ${hueCss(sec.pinHue)}`;
            }
            seg.title = `${sectionName(sec.label)} · ${fmtTime(sec.t0)}`;
            if (onSelect) seg.addEventListener('click', () => onSelect(i));
            strip.append(seg);
        });
        for(const ev of show.events || []) {
            if(ev.type !== 'drop' && !ev.user) continue;
            const mark = h.div(a.class('ss-tl-marker', ev.user ? 'user-cue' : ''));
            mark.style.left = `${Math.max(0, Math.min(100, (ev.t / total) * 100))}%`;
            mark.title = `${ev.type.toUpperCase()} · ${fmtTime(ev.t)}`;
            strip.append(mark);
        }
        return strip;
    }

    _cloneOverrides(raw) {
        const ov = raw && typeof raw === 'object' ? raw : {};
        return {
            offset_ms: Number(ov.offset_ms) || 0,
            downbeat_shift: Number(ov.downbeat_shift) || 0,
            genre: ov.genre || '',
            palette_mode: ov.palette_mode || '',
            pin_hue: Number.isFinite(ov.pin_hue) ? ov.pin_hue : null,
            section_overrides: ov.section_overrides ? JSON.parse(JSON.stringify(ov.section_overrides)) : {},
            extra_cues: Array.isArray(ov.extra_cues) ? ov.extra_cues.map((c) => ({ ...c })) : [],
            muted_events: Array.isArray(ov.muted_events) ? [...ov.muted_events] : [],
        };
    }

    _buildOverridesPayload(draft) {
        const out = {};
        if (draft.offset_ms) out.offset_ms = draft.offset_ms;
        if (draft.downbeat_shift) out.downbeat_shift = draft.downbeat_shift;
        if (draft.genre) out.genre = draft.genre;
        if (draft.palette_mode) out.palette_mode = draft.palette_mode;
        if (Number.isFinite(draft.pin_hue)) out.pin_hue = draft.pin_hue;
        if (draft.section_overrides && Object.keys(draft.section_overrides).length) {
            out.section_overrides = draft.section_overrides;
        }
        if (draft.extra_cues && draft.extra_cues.length) out.extra_cues = draft.extra_cues;
        if (draft.muted_events && draft.muted_events.length) out.muted_events = draft.muted_events;
        return out;
    }

    _renderCueEditor(song, show, savedOverrides) {
        const draft = this._cloneOverrides(savedOverrides);
        const sections = show.sections || [];
        let selectedIdx = sections.findIndex((s) => s.label === 'drop' || s.label === 'chorus');
        if (selectedIdx < 0) selectedIdx = 0;

        const wrap = h.div(a.class('ss-cue-editor'));
        const timelineSlot = h.div(a.class('ss-cue-tl-slot'));
        const secDetailSlot = h.div(a.class('ss-cue-sec-slot'));
        const cuesChipSlot = h.div(a.class('ss-cue-chips'));

        const previewShow = () => {
            const secs = sections.map((s, idx) => {
                const patch = draft.section_overrides[String(idx)] || {};
                return {
                    ...s,
                    label: patch.label || s.label,
                    pinHue: Number.isFinite(patch.pin_hue) ? patch.pin_hue : undefined,
                };
            });
            const baseEvents = (show.base_events || show.events || []).filter((e) => !e.user);
            const evs = baseEvents
                .filter((e) => !draft.muted_events.some((mt) => Math.abs(mt - e.t) <= 0.18))
                .concat(draft.extra_cues.map((c) => ({ ...c, user: true })))
                .sort((a1, b1) => a1.t - b1.t);
            return { ...show, sections: secs, events: evs };
        };

        const renderTimelineAndSection = () => {
            const cur = previewShow();
            Array.from(timelineSlot.children).forEach((el) => el.remove());
            timelineSlot.append(this._renderTimeline(cur, selectedIdx, (idx) => {
                selectedIdx = idx;
                renderTimelineAndSection();
            }));

            Array.from(secDetailSlot.children).forEach((el) => el.remove());
            const sec = cur.sections[selectedIdx];
            if (!sec) return;
            const key = String(selectedIdx);
            const patch = draft.section_overrides[key] || {};
            const hasPin = Number.isFinite(patch.pin_hue);
            const hueVal = hasPin ? patch.pin_hue : 210;

            const labelSel = h.select(a.class('ss-cue-select'));
            for (const lbl of SECTION_LABELS) {
                const opt = h.option(a.value(lbl), sectionName(lbl));
                if (lbl === sec.label) opt.selected = true;
                labelSel.append(opt);
            }
            labelSel.addEventListener('change', () => {
                const next = { ...(draft.section_overrides[key] || {}), label: labelSel.value };
                draft.section_overrides[key] = next;
                renderTimelineAndSection();
            });

            const pinSwatch = h.span(a.class('ss-cue-swatch'));
            pinSwatch.style.background = hasPin ? hueCss(hueVal) : 'var(--bg-secondary)';
            const pinRange = h.input(a.type('range'), a.class('ss-cue-range'), a.min('0'), a.max('359'), a.step('1'), a.value(String(Math.round(hueVal))));
            pinRange.disabled = !hasPin;
            const pinCheck = h.input(a.type('checkbox'));
            pinCheck.checked = hasPin;
            pinCheck.addEventListener('change', () => {
                const next = { ...(draft.section_overrides[key] || {}) };
                if (pinCheck.checked) next.pin_hue = Number(pinRange.value);
                else delete next.pin_hue;
                if (Object.keys(next).length) draft.section_overrides[key] = next;
                else delete draft.section_overrides[key];
                renderTimelineAndSection();
            });
            pinRange.addEventListener('input', () => {
                const hDeg = Number(pinRange.value);
                pinSwatch.style.background = hueCss(hDeg);
                draft.section_overrides[key] = { ...(draft.section_overrides[key] || {}), pin_hue: hDeg };
                renderTimelineAndSection();
            });

            secDetailSlot.append(
                h.div(a.class('ss-cue-sec-head'),
                    h.span(a.class('ss-cue-sec-title'), `${t('Section')} #${selectedIdx + 1} · ${fmtTime(sec.t0)}–${fmtTime(sec.t1)}`),
                    h.span(a.class('ss-cue-sec-hint'), t('Click timeline to pick section')),
                ),
                h.div(a.class('ss-cue-grid'),
                    h.label(a.class('ss-cue-field'),
                        h.span(a.class('ss-cue-label'), t('Label')),
                        labelSel,
                    ),
                    h.div(a.class('ss-cue-field'),
                        h.label(a.class('ss-cue-check'),
                            pinCheck,
                            h.span(a.class('ss-cue-label'), t('Pin Colour')),
                            pinSwatch,
                        ),
                        pinRange,
                    ),
                ),
            );
        };

        const renderCueChips = () => {
            Array.from(cuesChipSlot.children).forEach((el) => el.remove());
            const baseEvents = (show.base_events || show.events || []).filter((e) => !e.user && (e.type === 'drop' || e.type === 'impact'));
            for (const ev of baseEvents) {
                const muted = draft.muted_events.some((mt) => Math.abs(mt - ev.t) <= 0.18);
                const chip = h.button(
                    a.type('button'),
                    a.class('ss-cue-chip', muted ? 'muted' : ''),
                    on.click(() => {
                        if (muted) draft.muted_events = draft.muted_events.filter((mt) => Math.abs(mt - ev.t) > 0.18);
                        else draft.muted_events.push(Number(ev.t.toFixed(3)));
                        renderCueChips();
                        renderTimelineAndSection();
                    }),
                    `${muted ? '✕ ' : ''}${ev.type.toUpperCase()} ${fmtTime(ev.t)}`,
                );
                chip.title = muted ? t('Click to restore detected cue') : t('Click to mute false-positive cue');
                cuesChipSlot.append(chip);
            }
            draft.extra_cues.forEach((cue, idx) => {
                const chip = h.button(
                    a.type('button'),
                    a.class('ss-cue-chip', 'custom'),
                    on.click(() => {
                        draft.extra_cues.splice(idx, 1);
                        renderCueChips();
                        renderTimelineAndSection();
                    }),
                    `★ ${cue.type.toUpperCase()} ${fmtTime(cue.t)} ×`,
                );
                chip.title = t('Remove custom cue');
                cuesChipSlot.append(chip);
            });
            if (!cuesChipSlot.children.length) {
                cuesChipSlot.append(h.span(a.class('ss-cue-empty'), t('No cues yet — add a drop, impact, riser or blackout below.')));
            }
        };

        // ---- Global song controls (genre, palette mode, nudge, downbeat shift) ----
        const genreSel = h.select(a.class('ss-cue-select'));
        for (const [val, text] of GENRE_OPTIONS) {
            const opt = h.option(a.value(val), t(text));
            if (val === draft.genre) opt.selected = true;
            genreSel.append(opt);
        }
        genreSel.addEventListener('change', () => { draft.genre = genreSel.value; });

        const palSel = h.select(a.class('ss-cue-select'));
        for (const [val, text] of PALETTE_MODES) {
            const opt = h.option(a.value(val), t(text));
            if (val === draft.palette_mode) opt.selected = true;
            palSel.append(opt);
        }
        palSel.addEventListener('change', () => { draft.palette_mode = palSel.value; });

        const offLabel = h.span(a.class('ss-cue-val'), `${draft.offset_ms >= 0 ? '+' : ''}${draft.offset_ms} ms`);
        const offRange = h.input(a.type('range'), a.class('ss-cue-range'), a.min('-250'), a.max('250'), a.step('10'), a.value(String(draft.offset_ms)));
        offRange.addEventListener('input', () => {
            draft.offset_ms = Number(offRange.value) || 0;
            offLabel.textContent = `${draft.offset_ms >= 0 ? '+' : ''}${draft.offset_ms} ms`;
        });

        const shiftWrap = h.div(a.class('ss-cue-seg-btns'));
        const shiftBtns = [];
        for (const s of [-2, -1, 0, 1, 2]) {
            const btn = h.button(a.type('button'), a.class('ss-cue-seg-btn', draft.downbeat_shift === s ? 'active' : ''),
                on.click(() => {
                    draft.downbeat_shift = s;
                    shiftBtns.forEach(([v, el]) => el.classList.toggle('active', v === s));
                }),
                s > 0 ? `+${s}` : String(s),
            );
            shiftBtns.push([s, btn]);
            shiftWrap.append(btn);
        }

        // ---- Add custom cue controls ----
        const timeInput = h.input(a.type('text'), a.class('ss-cue-time'), a.placeholder('mm:ss'));
        const typeSel = h.select(a.class('ss-cue-select'));
        for (const [val, text] of CUE_TYPES) typeSel.append(h.option(a.value(val), t(text)));

        const addCue = (usePlayhead) => {
            let tSec = null;
            if (usePlayhead && window.player && window.player.currentSong?.id === song.id && window.player.audio) {
                tSec = Number(window.player.audio.currentTime) || 0;
            } else {
                tSec = parseTime(timeInput.value);
            }
            if (tSec == null) {
                const app = useContext().get('app');
                app?.showToast?.(usePlayhead ? 'Play this song to stamp at playhead, or type mm:ss' : 'Enter a valid time (mm:ss)', 'info');
                return;
            }
            const cue = { t: Number(tSec.toFixed(3)), type: typeSel.value };
            if (cue.type === 'stop') cue.dur = 0.35;
            if (cue.type === 'riser') cue.dur = 4.0;
            draft.extra_cues.push(cue);
            draft.extra_cues.sort((a1, b1) => a1.t - b1.t);
            timeInput.value = '';
            renderCueChips();
            renderTimelineAndSection();
        };

        const saveBtn = h.button(a.type('button'), a.class('btn', 'btn-primary', 'ss-cue-save'),
            on.click(async () => {
                const payload = this._buildOverridesPayload(draft);
                const res = await useLightshowService().saveOverrides(song.id, payload);
                const app = useContext().get('app');
                if (res.error) {
                    Logger.error(res.error);
                    app?.showToast?.('Could not save cue overrides', 'error');
                    return;
                }
                app?.showToast?.('Light show overrides saved', 'success');
                this._reloadPlayerShow(song.id);
                this._renderLightshow();
            }),
            t('Save Overrides'),
        );

        const hasSaved = savedOverrides && Object.keys(savedOverrides).length > 0;
        const resetBtn = h.button(a.type('button'), a.class('btn', 'ss-cue-reset'),
            on.click(async () => {
                const res = await useLightshowService().resetOverrides(song.id);
                const app = useContext().get('app');
                if (res.error) {
                    app?.showToast?.('Could not reset overrides', 'error');
                    return;
                }
                app?.showToast?.('Light show overrides reset', 'success');
                this._reloadPlayerShow(song.id);
                this._renderLightshow();
            }),
            t('Reset'),
        );
        if (!hasSaved) resetBtn.classList.add('hidden');

        wrap.append(
            timelineSlot,
            secDetailSlot,
            h.div(a.class('ss-cue-grid'),
                h.label(a.class('ss-cue-field'), h.span(a.class('ss-cue-label'), t('Style Override')), genreSel),
                h.label(a.class('ss-cue-field'), h.span(a.class('ss-cue-label'), t('Palette Source')), palSel),
                h.div(a.class('ss-cue-field'),
                    h.div(a.class('ss-cue-label-row'), h.span(a.class('ss-cue-label'), t('Beat Timing Nudge')), offLabel),
                    offRange,
                ),
                h.div(a.class('ss-cue-field'),
                    h.span(a.class('ss-cue-label'), t('Downbeat Shift (beats)')),
                    shiftWrap,
                ),
            ),
            h.div(a.class('ss-cue-add-block'),
                h.span(a.class('ss-cue-label'), t('Cue Points')),
                cuesChipSlot,
                h.div(a.class('ss-cue-add-row'),
                    typeSel,
                    timeInput,
                    h.button(a.type('button'), a.class('btn', 'ss-cue-btn'), on.click(() => addCue(false)), t('Add')),
                    h.button(a.type('button'), a.class('btn', 'ss-cue-btn'), on.click(() => addCue(true)), t('Stamp Now')),
                ),
            ),
            h.div(a.class('ss-cue-actions'), saveBtn, resetBtn),
        );

        renderTimelineAndSection();
        renderCueChips();
        return wrap;
    }

    /**
     * @param {Array<{ label: string }>} sections
     */
    _renderSectionChips(sections) {
        const counts = {};
        for(const sec of sections) counts[sec.label] = (counts[sec.label] || 0) + 1;

        const chips = h.div(a.class('ss-chips'));
        Object.entries(counts)
            .sort((x, y) => y[1] - x[1])
            .slice(0, 4)
            .forEach(([label, count]) => {
                chips.append(h.span(a.class('ss-chip'), `${count} ${sectionName(label)}`));
            });
        return chips;
    }

    async _renderLightshow() {
        const container = this._lightshowList.value;
        if(!container) return false;
        clearTimeout(this._lightshowPoll);
        this._lightshowPoll = null;

        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return false;
        const pollToken = this._pollToken;

        const data = await useLightshowService().status(song.id);
        if(!this._isPollActive(pollToken, song.id)) return false;
        Array.from(container.children).forEach(el => el.remove());

        const show = !data.error && data.value ? data.value.show : null;
        const overrides = !data.error && data.value ? data.value.overrides : null;
        const job = !data.error && data.value ? data.value.job : null;
        const current = !!(show && show.current);
        const busy = !!job && (job.status === 'queued' || job.status === 'running');

        if(current) {
            const genre = (show.profile && show.profile.genre) || 'pop';
            container.append(h.div(a.class('ss-stats'),
                h.div(a.class('ss-stat'),
                    h.div(a.class('ss-stat-value'), String(Math.round(show.tempo || 0))),
                    h.div(a.class('ss-stat-label'), 'BPM'),
                ),
                h.div(a.class('ss-stat'),
                    h.div(a.class('ss-stat-value'), `${show.meter || 4}/4`),
                    h.div(a.class('ss-stat-label'), t('Meter')),
                ),
                h.div(a.class('ss-stat'),
                    h.div(a.class('ss-stat-value'), String(show.sections.length)),
                    h.div(a.class('ss-stat-label'), t('Sections')),
                ),
                h.div(a.class('ss-stat'),
                    h.div(a.class('ss-stat-value', 'ss-stat-text'),
                        genre === 'hiphop' ? t('Hip-hop') : genre === 'edm' ? 'EDM' : t(genre.charAt(0).toUpperCase() + genre.slice(1))),
                    h.div(a.class('ss-stat-label'), t('Style')),
                ),
                this._renderSectionChips(show.sections),
            ));
            container.append(this._renderCueEditor(song, show, overrides));
        } else if(busy) {
            container.append(h.div(a.class('ss-empty'),
                I.Spinner(),
                h.div(a.class('ss-empty-title'), job.status === 'running' ? t('Analysing this song\u2026') : t('Queued for analysis')),
                h.div(a.class('ss-empty-detail'), t('Rainy is mapping its beats, sections and drops on the server. The live engine plays meanwhile.')),
            ));
        } else if(job && job.status === 'failed') {
            container.append(h.div(a.class('ss-empty'),
                I.Bolt(),
                h.div(a.class('ss-empty-title'), t('Analysis failed')),
                h.div(a.class('ss-empty-detail'), t(job.error || 'The audio could not be analysed.')),
            ));
        } else {
            container.append(h.div(a.class('ss-empty'),
                I.Bolt(),
                h.div(a.class('ss-empty-title'), t('Not analysed yet')),
                h.div(a.class('ss-empty-detail'), t('Analyse it and the rig will hit every beat, build and drop of this song. It also happens automatically the first time it plays.')),
            ));
        }

        if(!busy) {
            container.append(h.button(a.class('btn', 'btn-primary', 'ss-cta'), on.click(() => this.analyseLightshow()),
                I.Bolt(),
                h.span(current ? t('Re-analyse Light Show') : job && job.status === 'failed' ? t('Try Again') : t('Analyse Now')),
            ));
        }

        if(show) {
            container.append(this._renderRow({
                icon: I.Bin(),
                title: 'Remove Light Show',
                subtitle: 'It is rebuilt the next time the song plays',
                onClick: () => this.removeLightshow(),
                variant: 'danger',
            }));
        }

        // Follow a running analysis while the modal stays open.
        if(busy) {
            this._lightshowPoll = setTimeout(async () => {
                this._lightshowPoll = null;
                if(!this._isPollActive(pollToken, song.id)) return;
                if(await this._renderLightshow()) this._reloadPlayerShow(song.id);
            }, 2000);
        }
        return current;
    }

    _reloadPlayerShow(songId) {
        if(window.player && window.player.lightShow && window.player.currentSong?.id === songId) {
            window.player.lightShow.loadScript(songId, true);
        }
    }

    async _renderLyrics() {
        const container = this._lyricsList.value;
        if(!container) return;
        Array.from(container.children).forEach(el => el.remove());

        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return;

        let lines = [];
        let synced = false;
        let state = 'none';
        const data = await useLyricsService().get(song.id);
        if(!data.error && data.value && data.value.lyrics) {
            const lyrics = data.value.lyrics;
            if(Array.isArray(lyrics.synced) && lyrics.synced.length) {
                lines = lyrics.synced.map(l => l.text).filter(t => t && t.trim());
                synced = true;
                state = 'found';
            } else if(lyrics.plain) {
                lines = lyrics.plain.split('\n').map(s => s.trim()).filter(Boolean);
                state = 'found';
            }
        } else if(data.error && data.error.state === 'not_fetched') {
            state = 'not_fetched';
        }

        if(state === 'found' && lines.length) {
            const preview = h.div(a.class('ss-lyrics'));
            preview.append(h.div(a.class('ss-lyrics-meta'),
                synced ? h.span(a.class('ss-synced-chip'), t('Synced')) : h.span(a.class('ss-plain-chip'), t('Plain text')),
                h.span(a.class('ss-lyrics-count'), t('{count} lines', { count: lines.length })),
            ));
            for(const line of lines.slice(0, 5)) {
                preview.append(h.div(a.class('ss-lyrics-line'), line));
            }
            if(lines.length > 5) {
                preview.append(h.div(a.class('ss-lyrics-fade')));
                preview.append(h.div(a.class('ss-lyrics-more'), t('+ {count} more lines', { count: lines.length - 5 })));
            }
            container.append(preview);
        } else {
            container.append(h.div(a.class('ss-empty'),
                I.Lyrics(),
                h.div(a.class('ss-empty-title'),
                    state === 'not_fetched' ? t('Lyrics haven\u2019t been fetched') : t('No lyrics for this song')),
                h.div(a.class('ss-empty-detail'),
                    state === 'not_fetched'
                        ? t('Run an automatic fetch, or search LRCLIB yourself and hand-pick the right version.')
                        : t('The automatic search came up empty \u2014 try a manual search, the lyrics might still be there.')),
            ));
        }

        container.append(h.button(a.class('btn', 'btn-primary', 'ss-cta'), on.click(() => this.findLyrics()),
            I.Magnifier(),
            h.span(t('Find Lyrics\u2026')),
        ));

        const rowIcon = h.div(a.class('ss-row-icon'), I.Refresh());
        const rowTitle = h.div(a.class('ss-row-title'), t('Auto-fetch Lyrics'));
        const row = h.div(a.class('ss-row'), on.click(() => this.autoFetchLyrics(row, rowIcon, rowTitle)),
            rowIcon,
            h.div(a.class('ss-row-text'),
                rowTitle,
                h.div(a.class('ss-row-sub'), t('Let Rainy pick the best LRCLIB match automatically')),
            ),
        );
        container.append(row);

        if(synced) {
            container.append(this._renderRow({
                icon: I.Refresh(),
                title: 'Re-time Words',
                subtitle: 'Redo the word-by-word timing against the audio (applies the next time the song loads)',
                onClick: () => this.realignLyrics(),
            }));
        }

        if(state === 'found') {
            container.append(this._renderRow({
                icon: I.Bin(),
                title: 'Remove Lyrics',
                subtitle: 'Clears cached lyrics so they can be re-fetched',
                onClick: () => this.removeLyrics(),
                variant: 'danger',
            }));
        }
    }

    /**
     * @param {{ icon: SVGElement, title: string, subtitle: string, onClick: () => void, variant?: string }} opts
     */
    _renderRow({ icon, title, subtitle, onClick, variant }) {
        return h.div(a.class('ss-row', variant ?? ''), on.click(onClick),
            h.div(a.class('ss-row-icon'), icon),
            h.div(a.class('ss-row-text'),
                h.div(a.class('ss-row-title'), t(title)),
                h.div(a.class('ss-row-sub'), t(subtitle)),
            ),
        );
    }

    /**
     * @param {HTMLElement} row
     * @param {HTMLElement} rowIcon
     * @param {HTMLElement} rowTitle
     */
    async autoFetchLyrics(row, rowIcon, rowTitle) {
        if(row.classList.contains('busy')) return;

        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return;

        /** @type {import('../app.js').RainyApp} */
        const app = useContext().get('app');

        row.classList.add('busy');
        Array.from(rowIcon.children).forEach(el => el.remove());
        rowIcon.append(I.Spinner());
        rowTitle.textContent = t('Fetching from LRCLIB\u2026');

        const data = await useLyricsService().fetch(song.id);
        if(data.error) {
            Logger.error(data.error);
            app.showToast('No lyrics found for this song', 'error');
        } else {
            app.showToast('Lyrics fetched', 'success');
            if(window.player && window.player.currentSong && window.player.currentSong.id === song.id) {
                window.player.loadLyrics(song.id);
            }
        }

        this._renderLyrics();
    }

    async realignLyrics() {
        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return;

        /** @type {import('../app.js').RainyApp} */
        const app = useContext().get('app');
        const data = await useLyricsService().analyze(song.id);
        if(data.error) {
            Logger.error(data.error);
            app.showToast('Could not start the lyrics timing', 'error');
            return;
        }
        app.showToast('Re-timing lyrics\u2026 this takes a few seconds', 'success');
    }

    async analyseLightshow() {
        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return;

        /** @type {import('../app.js').RainyApp} */
        const app = useContext().get('app');
        const data = await useLightshowService().analyze(song.id);
        if(data.error) {
            Logger.error(data.error);
            app.showToast('Could not start the light show analysis', 'error');
            return;
        }
        app.showToast('Analysing light show\u2026', 'success');
        this._renderLightshow();
    }

    async removeLightshow() {
        this.hide();

        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return;

        /** @type {import('../app.js').RainyApp} */
        const app = useContext().get('app');

        const data = await useLightshowService().remove(song.id);
        if(data.error) {
            Logger.error(data.error);
            app.showToast('Failed to remove light show', 'error');
            return;
        }

        app.showToast('Light show removed', 'success');

        if(window.player && window.player.lightShow && window.player.currentSong?.id === song.id) {
            window.player.lightShow.clearScript(song.id);
        }
    }

    findLyrics() {
        this.hide();

        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return;

        /** @type {import('./lyricsModal.js').LyricsModal} */
        const modal = document.querySelector('rainy-lyrics-modal');
        if(!modal) return;

        modal.show(song);
    }

    async removeLyrics() {
        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return;

        /** @type {import('../app.js').RainyApp} */
        const app = useContext().get('app');

        const data = await useLyricsService().remove(song.id);
        if(data.error) {
            Logger.error(data.error);
            app.showToast('Failed to remove lyrics', 'error');
            return;
        }

        app.showToast('Lyrics removed', 'success');

        if(window.player && window.player.currentSong && window.player.currentSong.id === song.id) {
            window.player.loadLyrics(song.id);
        }

        this._renderLyrics();
    }

    /**
     * Human-friendly label for an audio feature value.
     * @param {string} key
     * @param {number|string} value
     * @returns {string}
     */
    _formatFeature(key, value) {
        if(value === null || value === undefined || value === '') return '\u2014';
        switch(key) {
            case 'tempo_bpm': return `${Math.round(Number(value))} BPM`;
            case 'key_name': return String(value);
            case 'loudness_db': return `${Number(value).toFixed(1)} dB`;
            case 'danceability': return Number(value).toFixed(2);
            case 'energy': {
                // Raw signal power — normalise to a 0-100 feel via log scale.
                const v = Number(value);
                const norm = v > 0 ? Math.min(100, Math.round(Math.log10(v + 1) * 18)) : 0;
                return `${norm}/100`;
            }
            case 'spectral_centroid': return `${Math.round(Number(value))} Hz`;
            case 'tempo_confidence':
            case 'key_strength': return `${Math.round(Number(value) * 100)}%`;
            default: {
                const n = Number(value);
                return Number.isFinite(n) ? (n < 1 ? n.toFixed(3) : n.toFixed(1)) : String(value);
            }
        }
    }

    /**
     * @param {import('../services/enrichment.js').AudioFeatures} features
     */
    _renderFeatureGrid(features) {
        const items = [
            ['tempo_bpm', 'Tempo'],
            ['key_name', 'Key', features.scale_type ? `${features.key_name} ${features.scale_type}` : null],
            ['danceability', 'Danceability'],
            ['energy', 'Energy'],
            ['loudness_db', 'Loudness'],
            ['spectral_centroid', 'Brightness'],
        ];

        const grid = h.div(a.class('ss-meta-grid'));
        for(const [key, label, override] of items) {
            const raw = override !== undefined && override !== null ? override : features[key];
            const display = override !== undefined && override !== null
                ? raw
                : this._formatFeature(key, features[key]);
            grid.append(h.div(a.class('ss-meta-cell'),
                h.div(a.class('ss-meta-value'), String(display ?? '\u2014')),
                h.div(a.class('ss-meta-label'), t(label)),
            ));
        }
        return grid;
    }

    /**
     * @param {Array<import('../services/enrichment.js').SongTag>} tags
     */
    _renderTagChips(tags) {
        const wrap = h.div(a.class('ss-meta-tags'));
        for(const tag of tags.slice(0, 12)) {
            const chip = h.span(a.class('ss-meta-tag', tag.source === 'musicbrainz' ? 'mb' : ''),
                tag.tag_name,
            );
            chip.title = t('{source} · weight {weight}', { source: tag.source, weight: tag.weight });
            wrap.append(chip);
        }
        return wrap;
    }

    /**
     * @param {Array<import('../services/enrichment.js').SimilarArtist>} artists
     */
    _renderSimilarArtists(artists) {
        const wrap = h.div(a.class('ss-meta-similar'));
        for(const rel of artists.slice(0, 8)) {
            const pct = Math.round(rel.similarity * 100);
            wrap.append(h.div(a.class('ss-meta-similar-row'),
                h.span(a.class('ss-meta-similar-name'), rel.related_artist),
                h.span(a.class('ss-meta-similar-bar'),
                    h.span(a.class('ss-meta-similar-fill'), a.style(`width: ${pct}%`)),
                ),
                h.span(a.class('ss-meta-similar-pct'), `${pct}%`),
            ));
        }
        return wrap;
    }

    async _renderMetadata() {
        const container = this._metadataList.value;
        if(!container) return;
        Array.from(container.children).forEach(el => el.remove());

        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return;

        // Loading state
        container.append(h.div(a.class('ss-meta-loading'),
            I.Spinner(),
            h.span(t('Loading metadata\u2026')),
        ));

        const data = await useEnrichmentService().getMetadata(song.id);
        Array.from(container.children).forEach(el => el.remove());

        if(data.error || !data.value || !data.value.metadata) {
            Logger.error(data.error || 'Failed to load metadata');
            container.append(h.div(a.class('ss-empty'),
                I.Info(),
                h.div(a.class('ss-empty-title'), t('Couldn\u2019t load metadata')),
                h.div(a.class('ss-empty-detail'), t('Something went wrong fetching this song\u2019s analysis.')),
            ));
            return;
        }

        const meta = data.value.metadata;
        const hasFeatures = meta.features && Object.keys(meta.features).length > 0;
        const hasTags = Array.isArray(meta.tags) && meta.tags.length > 0;
        const hasSimilar = Array.isArray(meta.similar_artists) && meta.similar_artists.length > 0;
        const hasAny = hasFeatures || hasTags || hasSimilar || meta.musicbrainz_id;

        if(!hasAny) {
            container.append(h.div(a.class('ss-empty'),
                I.Info(),
                h.div(a.class('ss-empty-title'), t('No metadata yet')),
                h.div(a.class('ss-empty-detail'), t('Analyse this song to extract its audio profile, genre tags and similar artists \u2014 all locally and from free open databases.')),
            ));
        } else {
            if(hasFeatures) {
                container.append(h.div(a.class('ss-meta-section-title'), t('Audio Profile')));
                container.append(this._renderFeatureGrid(meta.features));
            }
            if(hasTags) {
                container.append(h.div(a.class('ss-meta-section-title'), t('Tags & Genre')));
                container.append(this._renderTagChips(meta.tags));
            }
            if(hasSimilar) {
                container.append(h.div(a.class('ss-meta-section-title'),
                    t('Similar to {name}', { name: meta.primary_artist || t('artist') })));
                container.append(this._renderSimilarArtists(meta.similar_artists));
            }
            if(meta.musicbrainz_id) {
                container.append(h.div(a.class('ss-meta-mbid'),
                    h.span(`${t('MusicBrainz ID')}: `),
                    h.code(meta.musicbrainz_id),
                ));
            }
        }

        // Enrich / re-analyse action
        const ctaIcon = h.span(a.class('ss-cta-icon'), I.Refresh());
        const ctaLabel = h.span(hasAny ? t('Re-analyse Song') : t('Analyse Song'));
        const cta = h.button(a.class('btn', 'btn-primary', 'ss-cta'), on.click(() => this.runEnrichment(cta, ctaIcon, ctaLabel, hasAny)),
            ctaIcon,
            ctaLabel,
        );
        container.append(cta);
    }

    /**
     * @param {HTMLElement} cta
     * @param {HTMLElement} ctaIcon
     * @param {HTMLElement} ctaLabel
     * @param {boolean} [force] redo audio analysis even if features exist
     */
    async runEnrichment(cta, ctaIcon, ctaLabel, force = false) {
        if(cta.classList.contains('busy')) return;

        /** @type {SongModel?} */
        const song = this.get('current-song');
        if(!song) return;

        /** @type {import('../app.js').RainyApp} */
        const app = useContext().get('app');

        cta.classList.add('busy');
        Array.from(ctaIcon.children).forEach(el => el.remove());
        ctaIcon.append(I.Spinner());
        ctaLabel.textContent = t('Analysing\u2026');

        const pollToken = this._pollToken;
        const data = await useEnrichmentService().enrichSong(song.id, force);
        if(!this._isPollActive(pollToken, song.id)) return;
        if(data.error) {
            Logger.error(data.error);
            app.showToast('Failed to start analysis', 'error');
            cta.classList.remove('busy');
            ctaLabel.textContent = t('Analyse Song');
            Array.from(ctaIcon.children).forEach(el => el.remove());
            ctaIcon.append(I.Refresh());
            return;
        }

        // Poll the enrichment job until it finishes, then re-render.
        const jobId = data.value && data.value.job ? data.value.job.id : null;
        let finished = false;
        for(let i = 0; i < 60 && !finished; i++) {
            await this._sleepPoll(1000);
            if(!this._isPollActive(pollToken, song.id)) return;
            const status = await useEnrichmentService().status();
            if(!this._isPollActive(pollToken, song.id)) return;
            if(status.error || !status.value) break;
            const job = status.value.job;
            if(job && job.id === jobId && (job.status === 'completed' || job.status === 'failed')) {
                finished = true;
                if(job.status === 'completed') {
                    app.showToast('Metadata analysis complete', 'success');
                } else {
                    app.showToast(job.error || 'Analysis failed', 'error');
                }
            }
        }

        if(!this._isPollActive(pollToken, song.id)) return;
        cta.classList.remove('busy');
        this._renderMetadata();
    }

    render() {
        return H.of(Modal,
            p.onHide(() => this._stopPolls()),
            h.div(this._cover, a.slot('header-icon'), a.class('ss-cover')),
            h.h2(a.slot('header-title'), t('Song Settings')),
            h.p(a.slot('header-subtitle'), h.span(this._songName)),
            h.div(a.slot('body'), a.class('ss-body'),
                h.div(a.class('ss-rail'),
                    h.button(this._navLightshow, a.class('ss-nav', 'active'), on.click(() => this.set('active-tab', 'lightshow')),
                        I.Bolt(),
                        h.span(t('Light Show')),
                    ),
                    h.button(this._navLyrics, a.class('ss-nav'), on.click(() => this.set('active-tab', 'lyrics')),
                        I.Lyrics(),
                        h.span(t('Lyrics')),
                    ),
                    h.button(this._navMetadata, a.class('ss-nav'), on.click(() => this.set('active-tab', 'metadata')),
                        I.Info(),
                        h.span(t('Metadata')),
                    ),
                ),
                h.div(this._paneLightshow, a.class('ss-pane', 'active'),
                    h.div(this._lightshowList, a.class('ss-pane-inner')),
                ),
                h.div(this._paneLyrics, a.class('ss-pane'),
                    h.div(this._lyricsList, a.class('ss-pane-inner')),
                ),
                h.div(this._paneMetadata, a.class('ss-pane'),
                    h.div(this._metadataList, a.class('ss-pane-inner')),
                ),
            ),
        );
    }
};

customElements.define(SongSettingsModal.componentName, SongSettingsModal);
