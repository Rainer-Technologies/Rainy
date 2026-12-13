/**
 * Insights View — editorial bento listening dashboard.
 *
 * Layout (top to bottom):
 *   1. Hero Bento: Animated Streak Banner + 2×2 KPI strip paired alongside the
 *      interactive Listening Calendar with quick-range presets.
 *   2. Rhythm & Activity: Listening Clock (24h + weekday) and Listening Trend.
 *   3. Top Rankings: Top Artists, Top Songs, Top Albums, Top Genres with
 *      proportional bars, artwork/monograms, and drill-down navigation.
 *   4. Bottom Context: On This Day + Recently Played (all time), or a
 *      chronological "What you played" timeline when a single day is selected.
 *
 * No external chart library: charts are HTML flex bars; colours are theme tokens.
 */
import { Logger } from '../helper/logger.js';
import { Utils } from './utils.js';
import { useContext } from '../helper/context.js';
import { useInsightsService } from '../services/insights.js';
import { usePlaybackService } from '../services/playback.js';
import { getLanguage, t } from '../i18n/index.js';

const esc = Utils.escapeHtml;

function toISO(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function parseISO(iso) {
    const [y, m, d] = String(iso).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
}

const ICONS = {
    flame: '<svg data-icon="fire" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67zM11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z"/></svg>',
    note: '<svg data-icon="music-note" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>',
    play: '<svg data-icon="play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    clock: '<svg data-icon="schedule" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg>',
    calendar: '<svg data-icon="calendar" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V9h14v11z"/></svg>',
    disc: '<svg data-icon="disc" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 14a4 4 0 1 1 4-4 4 4 0 0 1-4 4zm0-5.5A1.5 1.5 0 1 0 13.5 12 1.5 1.5 0 0 0 12 10.5z"/></svg>',
    tag: '<svg data-icon="tag" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.41 11.58l-9-9A2 2 0 0 0 11 2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 .59 1.42l9 9A2 2 0 0 0 13 22a2 2 0 0 0 1.41-.59l7-7A2 2 0 0 0 22 13a2 2 0 0 0-.59-1.42zM6.5 8A1.5 1.5 0 1 1 8 6.5 1.5 1.5 0 0 1 6.5 8z"/></svg>',
    check: '<svg data-icon="check" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>',
    prev: '<svg data-icon="chevron-left" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>',
    next: '<svg data-icon="chevron-right" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8.59 16.59L10 18l6-6-6-6-1.41 1.41L13.17 12z"/></svg>',
    film: '<svg data-icon="movie" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V4h-4z"/></svg>',
    download: '<svg data-icon="save-alt" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 20h14v-2H5v2zM19 9h-4V3H9v6H5l7 7 7-7z"/></svg>',
    spark: '<svg data-icon="auto-awesome" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8L12 2z"/></svg>',
    trash: '<svg data-icon="delete" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>',
    close: '<svg data-icon="close" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>',
};

export class InsightsView {
    constructor(app, player) {
        this.app = app;
        this.player = player;
        this.currentView = null;
        this.selected = new Set();
        this.activePreset = 'all';
        this.history = [];
        this.allTimeOverview = null;
        this.viewMonth = null;      // {y, m} currently displayed calendar month
        this._generalToken = 0;
        this._refreshToken = 0;
        this._artistCovers = new Map();
        this._albumCovers = new Map();
        this._tooltipAbort = null;
        this._wrappedState = {
            open: false,
            periods: { years: [], months: [] },
            jobs: [],
            activeJobId: null,
            periodType: 'month',
            aspect: 'vertical',
            style: 'auto',
            pollTimer: null,
        };
        this.init();
    }

    init() {
        document.getElementById('nav-insights')?.addEventListener('click', (e) => {
            if (!this.app.shouldHandleInternalClick(e)) return;
            e.preventDefault();
            this.switchToInsights();
        });
        window.addEventListener('rainy:plays-recorded', () => {
            const view = document.getElementById('insights-view');
            if (this.currentView === 'insights' && view && !view.classList.contains('hidden')) {
                this.refresh();
            }
        });
    }

    async switchToInsights({ updateUrl = true } = {}) {
        if (updateUrl) return this.app.navigateTo('/insights');
        this.currentView = 'insights';
        useContext().set('current-view-type', 'insights');
        window.newViews?.hideAllViews();
        document.getElementById('insights-view')?.classList.remove('hidden');
        window.newViews?.updateNav('nav-insights');
        document.querySelector('.section-title').textContent = t('Insights');
        document.getElementById('library-subtitle').textContent = t('Your listening story and streaks');
        document.querySelector('.view-toggle')?.classList.add('hidden');
        document.getElementById('library-stats')?.classList.add('hidden');
        document.getElementById('playlist-menu-container')?.classList.add('hidden');
        document.querySelector('.section-header')?.classList.remove('hidden');
        this.selected = new Set();
        this.activePreset = 'all';
        this.buildLibraryCoverIndex();
        this.renderShell();
        await this.loadAll();
    }

    buildLibraryCoverIndex() {
        this._artistCovers.clear();
        this._albumCovers.clear();
        const songs = this.app?.librarySongs || [];
        for (const s of songs) {
            if (!s?.cover_path) continue;
            if (s.album) {
                const ak = String(s.album).trim().toLowerCase();
                if (ak && !this._albumCovers.has(ak)) this._albumCovers.set(ak, s.cover_path);
            }
            if (s.artist) {
                for (const name of Utils.splitArtists(s.artist)) {
                    const k = name.toLowerCase();
                    if (k && !this._artistCovers.has(k)) this._artistCovers.set(k, s.cover_path);
                }
            }
        }
    }

    renderShell() {
        const container = document.getElementById('insights-view');
        if (!container) return;
        container.innerHTML = `
            <div class="insights-page">
                <div class="insights-wrapped-bar">
                    <div class="insights-wrapped-bar-copy">
                        <span class="insights-wrapped-bar-icon">${ICONS.film}</span>
                        <div>
                            <div class="insights-wrapped-bar-title">${t('Wrapped Video Studio')}</div>
                            <div class="insights-wrapped-bar-sub">${t('Generate a dynamic music-synced recap video for any month or year.')}</div>
                        </div>
                    </div>
                    <button type="button" class="insights-wrapped-launch-btn" id="insights-open-wrapped">
                        ${ICONS.spark}
                        <span>${t('Create Wrapped Video')}</span>
                    </button>
                </div>
                <div class="insights-hero-grid">
                    <section class="insights-calendar-section">
                        <div class="insights-calendar-head">
                            <div class="insights-calendar-title-row">
                                <div class="insights-calendar-titles">
                                    <h2>${t('Listening calendar')}</h2>
                                    <div class="insights-selection">
                                        <span class="insights-selection-label" id="insights-selection-label">${t('All time')}</span>
                                        <button type="button" class="insights-clear-btn hidden" id="insights-clear-selection">${t('Clear')}</button>
                                    </div>
                                </div>
                                <div class="cal-presets" id="insights-cal-presets" role="group" aria-label="${esc(t('Quick range'))}">
                                    <button type="button" class="cal-preset active" data-preset="all">${t('All')}</button>
                                    <button type="button" class="cal-preset" data-preset="7d">${t('7 days')}</button>
                                    <button type="button" class="cal-preset" data-preset="month">${t('This month')}</button>
                                </div>
                            </div>
                        </div>
                        <div id="insights-calendar"></div>
                    </section>
                    <div class="insights-hero-side">
                        <div id="insights-streak-hero"></div>
                        <div id="insights-overview-kpis"></div>
                    </div>
                </div>
                <section id="insights-stats" class="insights-stats"></section>
                <div id="insights-general-bottom"></div>
                <div class="insights-tooltip hidden" id="insights-tooltip" role="tooltip"></div>
            </div>
        `;
        document.getElementById('insights-clear-selection')?.addEventListener('click', () => this.clearSelection());
        document.getElementById('insights-open-wrapped')?.addEventListener('click', () => this.openWrappedStudio());
        document.querySelectorAll('#insights-cal-presets .cal-preset').forEach(btn => {
            btn.addEventListener('click', () => this.applyPreset(btn.dataset.preset));
        });
        this.wireTooltip(container);
    }

    wireTooltip(container) {
        this._tooltipAbort?.abort();
        this._tooltipAbort = new AbortController();
        const { signal } = this._tooltipAbort;
        const tip = document.getElementById('insights-tooltip');
        if (!tip) return;
        const move = (e) => {
            const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 10);
            const y = Math.min(e.clientY + 16, window.innerHeight - tip.offsetHeight - 10);
            tip.style.left = `${Math.max(8, x)}px`;
            tip.style.top = `${Math.max(8, y)}px`;
        };
        container.addEventListener('mouseover', (e) => {
            const el = e.target.closest('[data-tip]');
            if (!el) return;
            tip.textContent = el.dataset.tip;
            tip.classList.remove('hidden');
            move(e);
        }, { signal });
        container.addEventListener('mousemove', (e) => {
            if (!tip.classList.contains('hidden')) move(e);
        }, { signal });
        container.addEventListener('mouseout', (e) => {
            const from = e.target.closest('[data-tip]');
            const to = e.relatedTarget?.closest?.('[data-tip]');
            if (from && from !== to) tip.classList.add('hidden');
        }, { signal });
    }

    async loadAll() {
        const cal = document.getElementById('insights-calendar');
        if (cal) cal.innerHTML = `<div class="insights-loading">${t('Loading your insights…')}</div>`;
        try {
            const res = await useInsightsService().getSummary();
            if (res.error) {
                Logger.error('Insights load error:', res.error);
                if (cal) cal.innerHTML = `<div class="empty-state"><h3>${t('Could not load insights')}</h3></div>`;
                return;
            }
            this.history = res.value.history || [];
            this.allTimeOverview = res.value.overview || null;
            this.renderStreakHero(res.value.streak || {});
            this.renderOverviewKPIs(res.value);
            this.renderCalendar();
            this.renderStats(res.value);
            this.renderBottom(res.value);
            this.updateSelectionBar();
        } catch (e) {
            Logger.error('Insights error:', e);
        }
    }

    async refresh() {
        const token = ++this._refreshToken;
        try {
            const res = await useInsightsService().getSummary([...this.selected]);
            if (token !== this._refreshToken) return;
            if (res.error) return Logger.error('Insights refresh error:', res.error);
            if (res.value.history?.length) this.history = res.value.history;
            if (this.selected.size === 0 && res.value.overview) {
                this.allTimeOverview = res.value.overview;
            }
            this.renderStreakHero(res.value.streak || {});
            this.renderOverviewKPIs(res.value);
            this.renderStats(res.value);
            this.renderBottom(res.value);
        } catch (e) {
            Logger.error('Insights refresh error:', e);
        }
    }

    // --- Streak hero (animated, evolving, with today's qualifier progress) ---

    streakTier(current) {
        if (current <= 0) return { tier: 0, label: t('No streak yet') };
        if (current < 3) return { tier: 1, label: t('Spark') };
        if (current < 7) return { tier: 2, label: t('Flame') };
        if (current < 14) return { tier: 3, label: t('Blaze') };
        if (current < 30) return { tier: 4, label: t('Inferno') };
        return { tier: 5, label: t('Legend') };
    }

    renderStreakHero(streak) {
        const slot = document.getElementById('insights-streak-hero');
        if (!slot) return;
        const current = streak.current || 0;
        const longest = streak.longest || 0;
        const minSecs = streak.min_seconds || 60;
        const { tier, label } = this.streakTier(current);
        const icon = tier === 0 ? ICONS.note : ICONS.flame;

        const todayIso = toISO(new Date());
        const todayRec = this.history.find(h => h.date === todayIso);
        const todaySecs = todayRec ? (todayRec.seconds || 0) : 0;

        let progressHtml = '';
        if (!streak.today_active && todaySecs > 0 && todaySecs < minSecs) {
            const pct = Math.min(99, Math.round((todaySecs / minSecs) * 100));
            const remaining = Utils.formatHumanDuration(minSecs - todaySecs);
            progressHtml = `
                <div class="streak-progress">
                    <div class="streak-progress-track">
                        <div class="streak-progress-fill" style="width:${pct}%"></div>
                    </div>
                    <span class="streak-progress-label">${esc(t('{done} / {goal} today — {left} left for today’s streak', {
                        done: Utils.formatHumanDuration(todaySecs),
                        goal: Utils.formatHumanDuration(minSecs),
                        left: remaining,
                    }))}</span>
                </div>
            `;
        } else if (streak.today_active) {
            progressHtml = `
                <div class="streak-today-ok">
                    <span class="streak-today-check">${ICONS.check}</span>
                    <span>${t('Today counted')}</span>
                </div>
            `;
        }

        slot.innerHTML = `
            <div class="streak-banner tier-${tier} ${streak.at_risk ? 'at-risk' : ''}">
                <div class="streak-banner-glow"></div>
                <div class="streak-banner-flame">
                    <span class="streak-flame-halo"></span>
                    <span class="streak-flame-anim">${icon}</span>
                </div>
                <div class="streak-banner-main">
                    <div class="streak-banner-top">
                        <span class="streak-banner-number">${current}</span>
                        <span class="streak-banner-unit">${t('day streak')}</span>
                        <span class="streak-tier-badge">${esc(label)}</span>
                    </div>
                    <div class="streak-banner-message">${esc(this.streakMessage(streak))}</div>
                    ${progressHtml}
                </div>
                <div class="streak-banner-best">
                    <span class="streak-banner-best-num">${longest}</span>
                    <span class="streak-banner-best-label">${t('best streak')}</span>
                </div>
            </div>
        `;
    }

    streakMessage(streak) {
        const current = streak.current || 0;
        const longest = streak.longest || 0;
        if (streak.today_active && current >= 7) return t("You're on fire! {n} days straight.", { n: current });
        if (streak.today_active) return t('Nice! {count} days in a row — keep it going.', { count: current });
        if (streak.at_risk) return t('Your {count}-day streak is at risk. Play something today to keep it!', { count: current });
        if (longest > 0) return t('Your best streak was {count} days. Start a new one today!', { count: longest });
        return t('Play a song to start your first listening streak.');
    }

    // --- 2×2 KPI strip with selection-accurate gauges & readouts ---

    renderOverviewKPIs(data) {
        const slot = document.getElementById('insights-overview-kpis');
        if (!slot) return;
        const ov = data?.overview || {};
        const lang = getLanguage();
        const fmtNum = (n) => Number(n || 0).toLocaleString(lang);

        const totalSecs = ov.total_seconds || 0;
        const totalPlays = ov.total_plays || 0;
        const uniqueSongs = ov.unique_songs || 0;
        const activeDays = ov.active_days || 0;
        const isFiltered = this.selected.size > 0;

        const timeSub = activeDays > 0
            ? t('{time} / active day', { time: Utils.formatHumanDuration(Math.round(totalSecs / activeDays)) })
            : t('No listening yet');
        const playsSub = activeDays > 0
            ? t('{n} / active day', { n: (totalPlays / activeDays).toFixed(1).replace(/\.0$/, '') })
            : '';
        const songsSub = uniqueSongs > 0 && totalPlays > 0
            ? t('{n}× avg plays', { n: (totalPlays / uniqueSongs).toFixed(1).replace(/\.0$/, '') })
            : '';
        const daysSub = isFiltered
            ? t('of {n} selected', { n: this.selected.size })
            : (ov.first_listen ? t('Since {date}', { date: this.formatShortDate(ov.first_listen, true) }) : '');

        // 1 & 2. Listening Time & Total Plays footers: clean fact pills only (no graphs)
        const scopeDays = isFiltered ? (data?.trends || []) : this.history;
        const singleDay = this.selected.size === 1;

        let timeFooter;
        if (singleDay) {
            const avgPlay = totalPlays > 0 ? Utils.formatHumanDuration(Math.round(totalSecs / totalPlays)) : '—';
            timeFooter = this.kpiFact(t('Avg / play'), avgPlay);
        } else {
            const peakSecDay = scopeDays.reduce((best, h) =>
                (h.seconds || 0) > (best?.seconds || 0) ? h : best, null);
            timeFooter = peakSecDay && peakSecDay.seconds > 0
                ? this.kpiFact(t('Peak day'), `${this.formatShortDate(peakSecDay.date, false)} · ${Utils.formatHumanDuration(peakSecDay.seconds)}`)
                : this.kpiFact(t('Peak day'), '—');
        }

        let playsFooter;
        if (singleDay) {
            const hours = data?.clock?.hours || [];
            const maxH = Math.max(0, ...hours);
            const peakH = maxH > 0 ? `${String(hours.indexOf(maxH)).padStart(2, '0')}:00` : '—';
            playsFooter = this.kpiFact(t('Peak hour'), peakH);
        } else {
            const peakPlayDay = scopeDays.reduce((best, h) =>
                (h.plays || 0) > (best?.plays || 0) ? h : best, null);
            playsFooter = peakPlayDay && peakPlayDay.plays > 0
                ? this.kpiFact(t('Peak day'), `${this.formatShortDate(peakPlayDay.date, false)} · ${fmtNum(peakPlayDay.plays)}`)
                : this.kpiFact(t('Peak day'), '—');
        }

        // 3. Unique Songs footer: clean variety pill (no slider/bar)
        const varietyPct = totalPlays > 0 ? Math.min(100, Math.round((uniqueSongs / totalPlays) * 100)) : 0;
        const songsFooter = this.kpiFact(t('Variety'), totalPlays > 0 ? `${varietyPct}%` : '—');

        // 4. Active Days footer: clean coverage/span pill (no slider/bar)
        const denom = isFiltered ? this.selected.size : Math.max(1, this.history.length);
        const activePct = denom > 0 ? Math.min(100, Math.round((activeDays / denom) * 100)) : 0;
        const daysFooter = isFiltered
            ? this.kpiFact(t('Active rate'), `${activePct}%`)
            : this.kpiFact(t('History'), t('{active} of {total} days', { active: activeDays, total: this.history.length || activeDays }));

        slot.innerHTML = `
            <div class="insights-overview-grid">
                ${this.statTile(Utils.formatHumanDuration(totalSecs), t('Listening Time'), timeSub, ICONS.clock, timeFooter, 'is-accent')}
                ${this.statTile(fmtNum(totalPlays), t('Total Plays'), playsSub, ICONS.play, playsFooter, 'is-plays')}
                ${this.statTile(fmtNum(uniqueSongs), t('Unique Songs'), songsSub, ICONS.note, songsFooter, 'is-songs')}
                ${this.statTile(fmtNum(activeDays), t('Active Days'), daysSub, ICONS.calendar, daysFooter, 'is-days')}
            </div>
        `;
    }

    kpiFact(label, value) {
        return `
            <div class="kpi-fact">
                <span class="kpi-fact-label">${esc(label)}</span>
                <span class="kpi-fact-value">${esc(value)}</span>
            </div>
        `;
    }

    statTile(value, label, sub, icon, visual = '', toneClass = '') {
        return `
            <div class="insights-stat ${toneClass}">
                <div class="insights-stat-head">
                    <span class="insights-stat-label">${esc(label)}</span>
                    <span class="insights-stat-icon">${icon}</span>
                </div>
                <div class="insights-stat-body">
                    <div class="insights-stat-value">${esc(String(value))}</div>
                    ${sub ? `<div class="insights-stat-sub">${esc(sub)}</div>` : ''}
                </div>
                <div class="insights-stat-visual">${visual}</div>
            </div>
        `;
    }

    // --- Single-month interactive calendar + quick range presets ---

    monthKey(y, m) { return `${y}-${String(m).padStart(2, '0')}`; }

    applyPreset(preset) {
        if (preset === 'all') {
            this.activePreset = 'all';
            return this.clearSelection();
        }
        const today = new Date();
        const todayIso = toISO(today);
        const next = new Set();

        if (preset === '7d') {
            for (let i = 0; i < 7; i++) {
                const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
                next.add(toISO(d));
            }
            this.viewMonth = { y: today.getFullYear(), m: today.getMonth() + 1 };
        } else if (preset === 'month') {
            const vm = this.viewMonth || { y: today.getFullYear(), m: today.getMonth() + 1 };
            const vk = this.monthKey(vm.y, vm.m);
            const daysInMonth = new Date(vm.y, vm.m, 0).getDate();
            for (let d = 1; d <= daysInMonth; d++) {
                const iso = `${vk}-${String(d).padStart(2, '0')}`;
                if (iso <= todayIso) next.add(iso);
            }
        }

        this.selected = next;
        this.activePreset = preset;
        this.renderCalendar();
        this.updateSelectionBar();
        this.refresh();
    }

    renderCalendar() {
        const slot = document.getElementById('insights-calendar');
        if (!slot) return;
        const history = this.history;
        if (!history.length) {
            slot.innerHTML = `<div class="insights-empty">${t('No listening yet')}</div>`;
            return;
        }
        const map = {};
        history.forEach(h => { map[h.date] = h; });
        const max = Math.max(1, ...history.map(h => h.seconds || 0));
        const firstKey = history[0].date.slice(0, 7);
        const lastKey = history[history.length - 1].date.slice(0, 7);
        if (!this.viewMonth) {
            const [ly, lm] = lastKey.split('-').map(Number);
            this.viewMonth = { y: ly, m: lm };
        }
        let vk = this.monthKey(this.viewMonth.y, this.viewMonth.m);
        if (vk < firstKey) { const [a, b] = firstKey.split('-').map(Number); this.viewMonth = { y: a, m: b }; vk = firstKey; }
        if (vk > lastKey) { const [a, b] = lastKey.split('-').map(Number); this.viewMonth = { y: a, m: b }; vk = lastKey; }
        const { y, m } = this.viewMonth;
        const todayIso = toISO(new Date());
        const firstDay = new Date(y, m - 1, 1);
        const offset = (firstDay.getDay() + 6) % 7;
        const daysInMonth = new Date(y, m, 0).getDate();
        const monthLabel = new Intl.DateTimeFormat(getLanguage(), { month: 'long', year: 'numeric' }).format(firstDay);
        const canPrev = vk > firstKey;
        const canNext = vk < lastKey;
        const wd = this.weekdayNames();

        let monthSecs = 0;
        let monthActiveDays = 0;
        let cells = '';
        for (let i = 0; i < offset; i++) cells += '<span class="cal-blank"></span>';
        for (let d = 1; d <= daysInMonth; d++) {
            const iso = `${vk}-${String(d).padStart(2, '0')}`;
            const rec = map[iso];
            const secs = rec ? (rec.seconds || 0) : 0;
            const plays = rec ? (rec.plays || 0) : 0;
            if (secs > 0) {
                monthSecs += secs;
                monthActiveDays++;
            }
            const level = secs > 0 ? Math.max(1, Math.min(4, Math.ceil((secs / max) * 4))) : 0;
            const sel = this.selected.has(iso) ? ' selected' : '';
            const today = iso === todayIso ? ' today' : '';
            const future = iso > todayIso;
            const dateLbl = this.formatTooltipDate(iso);
            const durText = secs > 0 ? Utils.formatHumanDuration(secs) : '';
            const tip = plays
                ? `${dateLbl} · ${durText} · ${t('{count} plays', { count: plays })}`
                : `${dateLbl} · ${Utils.formatHumanDuration(secs)}`;
            cells += `<button type="button" class="cal-day level-${level}${sel}${today}${future ? ' future' : ''}" data-date="${iso}" data-tip="${esc(tip)}" aria-pressed="${this.selected.has(iso)}"${future ? ' disabled' : ''}>
                <span class="cal-day-num">${d}</span>
                <span class="cal-day-time">${esc(durText)}</span>
            </button>`;
        }
        // Always fill a constant 6-row (42-cell) calendar grid so switching
        // months never shifts the calendar height or surrounding cards.
        const trailing = 42 - (offset + daysInMonth);
        for (let i = 0; i < trailing; i++) cells += '<span class="cal-blank"></span>';

        const monthSummary = monthActiveDays > 0
            ? `${t('{count} active days', { count: monthActiveDays })} · ${Utils.formatHumanDuration(monthSecs)}`
            : t('No listening this month');

        slot.innerHTML = `
            <div class="cal-nav">
                <div class="cal-nav-controls">
                    <button type="button" class="cal-arrow" id="cal-prev" ${canPrev ? '' : 'disabled'} aria-label="${esc(t('Previous month'))}">${ICONS.prev}</button>
                    <div class="cal-nav-label">${esc(monthLabel)}</div>
                    <button type="button" class="cal-arrow" id="cal-next" ${canNext ? '' : 'disabled'} aria-label="${esc(t('Next month'))}">${ICONS.next}</button>
                </div>
                <span class="cal-month-summary">${esc(monthSummary)}</span>
            </div>
            <div class="cal-single">
                <div class="cal-weekdays">${wd.map(n => `<span>${esc(n)}</span>`).join('')}</div>
                <div class="cal-grid">${cells}</div>
            </div>
            <div class="cal-footer">
                <span class="cal-hint">${t('Click days to filter your stats — click again to deselect.')}</span>
                <div class="cal-legend">
                    <span>${t('Less')}</span>
                    <span class="cal-sw level-0"></span><span class="cal-sw level-1"></span>
                    <span class="cal-sw level-2"></span><span class="cal-sw level-3"></span>
                    <span class="cal-sw level-4"></span>
                    <span>${t('More')}</span>
                </div>
            </div>
        `;
        document.getElementById('cal-prev')?.addEventListener('click', () => this.changeMonth(-1));
        document.getElementById('cal-next')?.addEventListener('click', () => this.changeMonth(1));
        slot.querySelectorAll('.cal-day[data-date]:not([disabled])').forEach(cell => {
            cell.addEventListener('click', () => this.toggleDay(cell.dataset.date));
        });
    }

    changeMonth(delta) {
        if (!this.viewMonth) return;
        let { y, m } = this.viewMonth;
        m += delta;
        if (m < 1) { m = 12; y--; }
        if (m > 12) { m = 1; y++; }
        this.viewMonth = { y, m };
        this.renderCalendar();
    }

    toggleDay(dateIso) {
        if (this.selected.has(dateIso)) this.selected.delete(dateIso);
        else this.selected.add(dateIso);
        this.activePreset = this.selected.size === 0 ? 'all' : null;
        const cell = document.querySelector(`.cal-day[data-date="${dateIso}"]`);
        if (cell) {
            cell.classList.toggle('selected', this.selected.has(dateIso));
            cell.setAttribute('aria-pressed', String(this.selected.has(dateIso)));
        }
        this.updateSelectionBar();
        this.refresh();
    }

    clearSelection() {
        this.selected.clear();
        this.activePreset = 'all';
        document.querySelectorAll('.cal-day.selected').forEach(c => {
            c.classList.remove('selected');
            c.setAttribute('aria-pressed', 'false');
        });
        this.updateSelectionBar();
        this.refresh();
    }

    updateSelectionBar() {
        const label = document.getElementById('insights-selection-label');
        const clear = document.getElementById('insights-clear-selection');
        const n = this.selected.size;
        if (label) {
            if (n === 0) label.textContent = t('All time');
            else if (n === 1) label.textContent = this.formatShortDate([...this.selected][0], true);
            else label.textContent = t('{count} days selected', { count: n });
        }
        if (clear) clear.classList.toggle('hidden', n === 0);
        document.querySelectorAll('#insights-cal-presets .cal-preset').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.preset === this.activePreset);
        });
    }

    // --- Selection-driven charts & top rankings ---

    renderStats(data) {
        const slot = document.getElementById('insights-stats');
        if (!slot) return;
        const selected = this.selected.size > 0;
        const albums = this.mergeTopAlbums(data.top_albums || []);
        const topSongs = data.top_songs || [];
        const topArtists = data.top_artists || [];
        const topGenres = data.top_genres || [];

        slot.innerHTML = `
            <div class="insights-clock-row">
                ${this.clockCard(data.clock || {})}
                ${this.trendCard(data.trends || [], selected)}
            </div>
            <div class="insights-tops">
                ${this.topArtistsCard(topArtists)}
                ${this.topSongsCard(topSongs)}
                ${this.topAlbumsCard(albums)}
                ${this.topGenresCard(topGenres)}
            </div>
        `;

        const playableTopSongs = topSongs.filter(s => s.id != null || s.videoId);
        slot.querySelectorAll('.insights-song-row[data-index]').forEach(row => {
            row.addEventListener('click', () => {
                const idx = parseInt(row.dataset.index, 10);
                const song = topSongs[idx];
                const playIdx = playableTopSongs.indexOf(song);
                if (playIdx >= 0) {
                    this.player.playSong(playIdx, playableTopSongs, { type: 'insights', id: null });
                }
            });
        });
        slot.querySelectorAll('.insights-artist-row[data-artist]').forEach(row => {
            row.addEventListener('click', () => {
                this.app?.switchToArtistsView?.(row.dataset.artist);
            });
        });
        slot.querySelectorAll('.insights-album-row[data-album]').forEach(row => {
            row.addEventListener('click', () => {
                window.newViews?.openAlbumDetail?.(row.dataset.album, row.dataset.artist || '');
            });
        });
    }

    mergeTopAlbums(rawAlbums) {
        const byName = new Map();
        for (const a of rawAlbums) {
            const name = String(a.name || '').trim();
            if (!name) continue;
            const key = name.toLowerCase();
            const existing = byName.get(key);
            const cover = a.cover_path || this._albumCovers.get(key) || null;
            if (existing) {
                existing.play_count += Number(a.play_count || 0);
                if (!existing.cover_path && cover) existing.cover_path = cover;
            } else {
                byName.set(key, {
                    name,
                    secondary: a.secondary ? Utils.dedupeArtists(a.secondary) : '',
                    cover_path: cover,
                    play_count: Number(a.play_count || 0),
                });
            }
        }
        return [...byName.values()]
            .sort((a, b) => b.play_count - a.play_count || a.name.localeCompare(b.name))
            .slice(0, 10);
    }

    clockCard(clock) {
        const hours = clock.hours || new Array(24).fill(0);
        const weekdays = clock.weekdays || new Array(7).fill(0);
        const maxHourVal = Math.max(0, ...hours);
        const peakHour = hours.indexOf(maxHourVal);
        const hourLabels = hours.map((_, i) => `${String(i).padStart(2, '0')}:00`);
        const peakLabel = maxHourVal > 0
            ? t('You listen most around {hour}:00', { hour: String(peakHour).padStart(2, '0') })
            : t('No listening yet');
        const peakChip = maxHourVal > 0
            ? `<span class="insights-meta-pill is-accent">${String(peakHour).padStart(2, '0')}:00 · ${Utils.formatHumanDuration(maxHourVal)}</span>`
            : '';

        const wdNames = this.weekdayNames();
        const maxWdVal = Math.max(0, ...weekdays);
        const peakWd = weekdays.indexOf(maxWdVal);
        const wdPeakMeta = maxWdVal > 0
            ? `<span class="insights-subhead-meta">${esc(wdNames[peakWd])} · ${Utils.formatHumanDuration(maxWdVal)}</span>`
            : '';

        return `
            <div class="insights-card insights-clock">
                <div class="insights-card-head">
                    <div class="insights-card-titles">
                        <h3>${t('Your listening clock')}</h3>
                        <p class="insights-card-sub">${esc(peakLabel)}</p>
                    </div>
                    ${peakChip}
                </div>
                ${this.barChart(hours, {
                    height: 112,
                    labels: hourLabels,
                    axisTicks: ['00:00', '06:00', '12:00', '18:00', '23:00'],
                    peak: true,
                    showGrid: true,
                })}
                <div class="insights-weekday">
                    <div class="insights-subhead">
                        <span>${t('By day of week')}</span>
                        ${wdPeakMeta}
                    </div>
                    ${this.barChart(weekdays, {
                        height: 60,
                        labels: wdNames,
                        perBarLabels: true,
                        peak: true,
                        showGrid: false,
                    })}
                </div>
            </div>
        `;
    }

    trendCard(trends, selected) {
        if (!trends.length) return '';
        const values = trends.map(d => d.seconds || 0);
        const plays = trends.map(d => d.plays || 0);
        const labels = trends.map(d => this.formatShortDate(d.date, false));
        const total = values.reduce((a, b) => a + b, 0);
        const maxVal = Math.max(0, ...values);
        const activeDaysCount = values.filter(v => v > 0).length;
        const avgActive = activeDaysCount > 0 ? Math.round(total / activeDaysCount) : 0;
        const title = selected ? t('Selected days') : t('Last 30 days');

        const axisTicks = this.pickAxisTicks(labels, 5);
        const metaChips = total > 0 ? `
            <div class="insights-meta-group">
                <span class="insights-meta-pill">${t('Peak')} · ${Utils.formatHumanDuration(maxVal)}</span>
                <span class="insights-meta-pill">${t('Avg')} · ${Utils.formatHumanDuration(avgActive)}</span>
            </div>
        ` : '';

        return `
            <div class="insights-card insights-trend">
                <div class="insights-card-head">
                    <div class="insights-card-titles">
                        <h3>${esc(title)}</h3>
                        <p class="insights-card-sub">${t('{time} of listening', { time: Utils.formatHumanDuration(total) })}</p>
                    </div>
                    ${metaChips}
                </div>
                <div class="insights-trend-body">
                    ${total > 0 ? this.barChart(values, {
                        height: 196,
                        labels,
                        plays,
                        axisTicks,
                        peak: true,
                        showGrid: true,
                    }) : `<div class="insights-chart-empty">${t('No listening yet')}</div>`}
                </div>
            </div>
        `;
    }

    pickAxisTicks(labels, maxTicks = 5) {
        const n = labels.length;
        if (!n) return [];
        if (n <= maxTicks) return labels;
        const out = [];
        for (let i = 0; i < maxTicks; i++) {
            const idx = Math.round((i * (n - 1)) / (maxTicks - 1));
            out.push(labels[idx]);
        }
        return out;
    }

    barChart(values, {
        height = 120,
        labels = null,
        plays = null,
        axisTicks = null,
        perBarLabels = false,
        peak = false,
        showGrid = false,
    } = {}) {
        const n = values.length;
        if (!n) return '';
        const maxVal = Math.max(0, ...values);
        const scale = Math.max(1, maxVal);
        const peakIdx = peak && maxVal > 0 ? values.indexOf(maxVal) : -1;

        const bars = values.map((v, i) => {
            const pct = v > 0 ? Math.max(4, (v / scale) * 100) : 0;
            const label = labels ? labels[i] : String(i);
            const playCount = plays ? plays[i] : 0;
            const tip = playCount
                ? `${label} · ${Utils.formatHumanDuration(v)} · ${t('{count} plays', { count: playCount })}`
                : `${label} · ${Utils.formatHumanDuration(v)}`;
            return `<div class="insights-bar-col${i === peakIdx ? ' is-peak' : ''}" data-tip="${esc(tip)}">
                <div class="insights-bar-track">
                    <div class="insights-bar${i === peakIdx ? ' peak' : ''}${v === 0 ? ' is-zero' : ''}" style="height:${pct.toFixed(1)}%"></div>
                </div>
            </div>`;
        }).join('');

        const gridHtml = showGrid ? `
            <div class="insights-chart-grid" aria-hidden="true">
                <span class="insights-grid-line"></span>
                <span class="insights-grid-line"></span>
            </div>
        ` : '';

        let axisHtml = '';
        if (perBarLabels && labels) {
            axisHtml = `<div class="insights-bar-labels">${labels.map((l, i) =>
                `<span class="${i === peakIdx ? 'is-peak' : ''}">${esc(l)}</span>`).join('')}</div>`;
        } else if (axisTicks && axisTicks.length) {
            axisHtml = `<div class="insights-axis-ticks${axisTicks.length === 1 ? ' is-single' : ''}">${axisTicks.map(l =>
                `<span>${esc(l)}</span>`).join('')}</div>`;
        }

        return `
            <div class="insights-chart-wrap">
                <div class="insights-chart" style="height:${height}px">
                    ${gridHtml}
                    ${bars}
                </div>
                ${axisHtml}
            </div>
        `;
    }

    weekdayNames() {
        try {
            const fmt = new Intl.DateTimeFormat(getLanguage(), { weekday: 'short' });
            return [0, 1, 2, 3, 4, 5, 6].map(d => fmt.format(new Date(2026, 10, 9 + d)).replace(/\.$/, ''));
        } catch (e) { return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; }
    }

    formatShortDate(iso, withYear = false) {
        try {
            const opts = withYear
                ? { day: 'numeric', month: 'short', year: 'numeric' }
                : { day: 'numeric', month: 'short' };
            return new Intl.DateTimeFormat(getLanguage(), opts).format(parseISO(iso));
        } catch (e) { return String(iso || ''); }
    }

    formatTooltipDate(iso) {
        try {
            return new Intl.DateTimeFormat(getLanguage(), {
                weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
            }).format(parseISO(iso));
        } catch (e) { return String(iso || ''); }
    }

    initials(name) {
        const clean = String(name || '').trim();
        if (!clean) return '♪';
        const parts = clean.split(/\s+/).filter(Boolean);
        if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
        return clean.slice(0, 2).toUpperCase();
    }

    topArtistsCard(artists) {
        const max = Math.max(1, ...artists.map(a => a.play_count || 0));
        const rows = artists.length ? artists.map((a, i) => {
            const pct = Math.max(4, Math.round(((a.play_count || 0) / max) * 100));
            const cover = this._artistCovers.get(String(a.name || '').trim().toLowerCase());
            const avatar = cover
                ? `<img src="/api/music/cover/${encodeURIComponent(cover)}" alt="" loading="lazy">`
                : `<span class="insights-avatar-initial">${esc(this.initials(a.name))}</span>`;
            return `
                <button type="button" class="insights-rank-row insights-artist-row is-interactive" data-artist="${esc(a.name)}" style="--bar-pct:${pct}%">
                    <span class="insights-rank${i < 3 ? ` rank-${i + 1}` : ''}">${i + 1}</span>
                    <span class="insights-artist-avatar">${avatar}</span>
                    <span class="insights-item-text">
                        <span class="insights-item-title">${esc(a.name)}</span>
                        <span class="insights-item-sub">${esc(t('{count} songs', { count: a.song_count || 0 }))}</span>
                    </span>
                    <span class="insights-row-metric">
                        <span class="insights-rank-count">${t('{count} plays', { count: a.play_count })}</span>
                    </span>
                </button>
            `;
        }).join('') : this.emptyCardBody(ICONS.note, t('Nothing yet'));

        return `
            <div class="insights-card insights-top">
                <div class="insights-card-head">
                    <h3>${t('Top Artists')}</h3>
                    ${artists.length ? `<span class="insights-count-badge">${artists.length}</span>` : ''}
                </div>
                <div class="insights-rank-list">${rows}</div>
            </div>
        `;
    }

    topSongsCard(songs) {
        const max = Math.max(1, ...songs.map(s => s.play_count || 0));
        const rows = songs.length ? songs.map((s, i) => {
            const pct = Math.max(4, Math.round(((s.play_count || 0) / max) * 100));
            const artistText = Utils.dedupeArtists(s.artist);
            const playable = s.id != null || !!s.videoId;
            const tag = playable ? 'button' : 'div';
            const attrs = playable
                ? `type="button" class="insights-song-row is-interactive" data-index="${i}"`
                : `class="insights-song-row"`;
            return `
                <${tag} ${attrs} style="--bar-pct:${pct}%">
                    <span class="insights-rank${i < 3 ? ` rank-${i + 1}` : ''}">${i + 1}</span>
                    <span class="insights-song-cover">
                        ${s.cover_path
                            ? `<img src="/api/music/cover/${encodeURIComponent(s.cover_path)}" alt="" loading="lazy">`
                            : `<span class="insights-no-cover">${ICONS.note}</span>`}
                        ${playable ? `<span class="insights-cover-play" aria-hidden="true">${ICONS.play}</span>` : ''}
                    </span>
                    <span class="insights-song-info">
                        <span class="insights-song-title">${esc(s.title)}</span>
                        <span class="insights-song-artist">${esc(artistText)}</span>
                    </span>
                    <span class="insights-row-metric">
                        <span class="insights-rank-count">${t('{count} plays', { count: s.play_count })}</span>
                        ${s.seconds ? `<span class="insights-metric-sub">${Utils.formatHumanDuration(s.seconds)}</span>` : ''}
                    </span>
                </${tag}>
            `;
        }).join('') : this.emptyCardBody(ICONS.note, t('Nothing yet'));

        return `
            <div class="insights-card insights-top">
                <div class="insights-card-head">
                    <h3>${t('Top Songs')}</h3>
                    ${songs.length ? `<span class="insights-count-badge">${songs.length}</span>` : ''}
                </div>
                <div class="insights-rank-list">${rows}</div>
            </div>
        `;
    }

    topAlbumsCard(albums) {
        const max = Math.max(1, ...albums.map(a => a.play_count || 0));
        const rows = albums.length ? albums.map((a, i) => {
            const pct = Math.max(4, Math.round(((a.play_count || 0) / max) * 100));
            return `
                <button type="button" class="insights-rank-row insights-album-row is-interactive" data-album="${esc(a.name)}" data-artist="${esc(a.secondary || '')}" style="--bar-pct:${pct}%">
                    <span class="insights-rank${i < 3 ? ` rank-${i + 1}` : ''}">${i + 1}</span>
                    <span class="insights-song-cover">
                        ${a.cover_path
                            ? `<img src="/api/music/cover/${encodeURIComponent(a.cover_path)}" alt="" loading="lazy">`
                            : `<span class="insights-no-cover">${ICONS.disc}</span>`}
                    </span>
                    <span class="insights-item-text">
                        <span class="insights-item-title">${esc(a.name)}</span>
                        ${a.secondary ? `<span class="insights-item-sub">${esc(a.secondary)}</span>` : ''}
                    </span>
                    <span class="insights-row-metric">
                        <span class="insights-rank-count">${t('{count} plays', { count: a.play_count })}</span>
                    </span>
                </button>
            `;
        }).join('') : this.emptyCardBody(ICONS.disc, t('Nothing yet'));

        return `
            <div class="insights-card insights-top">
                <div class="insights-card-head">
                    <h3>${t('Top Albums')}</h3>
                    ${albums.length ? `<span class="insights-count-badge">${albums.length}</span>` : ''}
                </div>
                <div class="insights-rank-list">${rows}</div>
            </div>
        `;
    }

    topGenresCard(genres) {
        const total = genres.reduce((sum, g) => sum + (g.play_count || 0), 0) || 1;
        const max = Math.max(1, ...genres.map(g => g.play_count || 0));
        const body = genres.length ? `<div class="insights-rank-list">${genres.map((g, i) => {
            const barPct = Math.max(6, Math.round(((g.play_count || 0) / max) * 100));
            const sharePct = Math.max(1, Math.round(((g.play_count || 0) / total) * 100));
            return `
                <div class="insights-rank-row insights-genre-row" style="--bar-pct:${barPct}%">
                    <span class="insights-rank${i < 3 ? ` rank-${i + 1}` : ''}">${i + 1}</span>
                    <span class="insights-item-text">
                        <span class="insights-item-title">${esc(g.name)}</span>
                    </span>
                    <span class="insights-genre-share">${sharePct}%</span>
                    <span class="insights-row-metric">
                        <span class="insights-rank-count">${t('{count} plays', { count: g.play_count })}</span>
                    </span>
                </div>
            `;
        }).join('')}</div>`
            : this.emptyCardBody(ICONS.tag, t('Nothing yet'), t('Genres appear as you play tagged tracks.'));

        return `
            <div class="insights-card insights-top${genres.length ? '' : ' is-empty'}">
                <div class="insights-card-head">
                    <h3>${t('Top Genres')}</h3>
                    ${genres.length ? `<span class="insights-count-badge">${genres.length}</span>` : ''}
                </div>
                ${body}
            </div>
        `;
    }

    emptyCardBody(icon, title, hint = '') {
        return `
            <div class="insights-empty-state">
                <span class="insights-empty-icon">${icon}</span>
                <div class="insights-empty-title">${esc(title)}</div>
                ${hint ? `<div class="insights-empty-hint">${esc(hint)}</div>` : ''}
            </div>
        `;
    }

    // --- Bottom section: General (all-time) or Day Timeline (1 day selected) ---

    renderBottom(data) {
        const bottom = document.getElementById('insights-general-bottom');
        if (!bottom) return;
        const token = ++this._generalToken;

        if (this.selected.size === 1) {
            const [iso] = [...this.selected];
            bottom.classList.remove('hidden');
            bottom.innerHTML = `
                <div class="insights-card insights-day-log" id="insights-day-log-card">
                    <div class="insights-card-head">
                        <div class="insights-card-titles">
                            <h3>${t('What you played')}</h3>
                            <p class="insights-card-sub">${esc(this.formatTooltipDate(iso))}</p>
                        </div>
                    </div>
                    <div class="insights-loading">${t('Loading day…')}</div>
                </div>
            `;
            this.fillDayLog(iso, token);
            return;
        }

        if (this.selected.size > 1) {
            bottom.classList.add('hidden');
            bottom.innerHTML = '';
            return;
        }

        bottom.classList.remove('hidden');
        const otdHtml = this.onThisDay(data.on_this_day || []);
        bottom.innerHTML = `
            <div class="insights-general-grid${otdHtml ? ' has-otd' : ''}">
                ${otdHtml}
                <div class="insights-card insights-recent" id="insights-recent-card">
                    <div class="insights-card-head">
                        <h3>${t('Recently Played')}</h3>
                    </div>
                    <div class="insights-loading">${t('Loading…')}</div>
                </div>
            </div>
        `;
        this.fillRecent(token, Boolean(otdHtml));
    }

    async fillDayLog(iso, token) {
        try {
            const res = await useInsightsService().getDay(iso);
            if (token !== this._generalToken) return;
            const card = document.getElementById('insights-day-log-card');
            if (!card) return;
            if (res.error) {
                card.querySelector('.insights-loading')?.remove();
                return;
            }
            const listens = res.value?.listens || [];
            const timeFmt = new Intl.DateTimeFormat(getLanguage(), { hour: '2-digit', minute: '2-digit' });
            const rows = listens.length ? listens.map((l) => {
                const when = l.played_at ? timeFmt.format(new Date(l.played_at)) : '';
                return `
                    <div class="insights-timeline-row">
                        <span class="insights-timeline-time">${esc(when)}</span>
                        <span class="insights-song-cover">
                            ${l.cover_path
                                ? `<img src="/api/music/cover/${encodeURIComponent(l.cover_path)}" alt="" loading="lazy">`
                                : `<span class="insights-no-cover">${ICONS.note}</span>`}
                        </span>
                        <span class="insights-song-info">
                            <span class="insights-song-title">${esc(l.title)}</span>
                            <span class="insights-song-artist">${esc(Utils.dedupeArtists(l.artist))}</span>
                        </span>
                        <span class="insights-recent-time">${Utils.formatHumanDuration(l.duration || 0)}</span>
                    </div>
                `;
            }).join('') : this.emptyCardBody(ICONS.clock, t('No listening yet'));

            card.innerHTML = `
                <div class="insights-card-head">
                    <div class="insights-card-titles">
                        <h3>${t('What you played')}</h3>
                        <p class="insights-card-sub">${esc(this.formatTooltipDate(iso))}</p>
                    </div>
                    ${listens.length ? `<span class="insights-count-badge">${t('{count} plays', { count: listens.length })}</span>` : ''}
                </div>
                <div class="insights-timeline-list${listens.length <= 1 ? ' is-single' : ''}">${rows}</div>
            `;
        } catch (e) { Logger.error('Day log error:', e); }
    }

    async fillRecent(token, hasOtd) {
        try {
            const res = await usePlaybackService().getRecentlyPlayed(12);
            if (token !== this._generalToken) return;
            const card = document.getElementById('insights-recent-card');
            if (!card) return;
            const songs = res.value?.songs || [];
            const rows = songs.map((s, i) => `
                <button type="button" class="insights-song-row is-interactive" data-index="${i}">
                    <span class="insights-song-cover">
                        ${s.cover_path
                            ? `<img src="/api/music/cover/${encodeURIComponent(s.cover_path)}" alt="" loading="lazy">`
                            : `<span class="insights-no-cover">${ICONS.note}</span>`}
                        <span class="insights-cover-play" aria-hidden="true">${ICONS.play}</span>
                    </span>
                    <span class="insights-song-info">
                        <span class="insights-song-title">${esc(s.title)}</span>
                        <span class="insights-song-artist">${esc(Utils.dedupeArtists(s.artist))}</span>
                    </span>
                    <span class="insights-recent-time">${esc(this.timeAgo(s.played_at))}</span>
                </button>
            `).join('');

            card.innerHTML = `
                <div class="insights-card-head">
                    <h3>${t('Recently Played')}</h3>
                    ${songs.length ? `<span class="insights-count-badge">${songs.length}</span>` : ''}
                </div>
                <div class="${hasOtd ? 'insights-rank-list' : 'insights-recent-grid'}">${rows || this.emptyCardBody(ICONS.clock, t('No History Yet'))}</div>
            `;
            card.querySelectorAll('.insights-song-row[data-index]').forEach(row => {
                row.addEventListener('click', () => {
                    const idx = parseInt(row.dataset.index, 10);
                    this.player.playSong(idx, songs, { type: 'recent', id: null });
                });
            });
        } catch (e) { Logger.error('Recent error:', e); }
    }

    onThisDay(groups) {
        if (!groups.length) return '';
        const blocks = groups.map(g => `
            <div class="insights-otd-year">
                <div class="insights-otd-label">${g.year}</div>
                <div class="insights-otd-songs">
                    ${g.songs.slice(0, 4).map(s => `
                        <div class="insights-otd-item">
                            <span class="insights-otd-thumb">
                                ${s.cover_path
                                    ? `<img src="/api/music/cover/${encodeURIComponent(s.cover_path)}" alt="" loading="lazy">`
                                    : `<span class="insights-no-cover">${ICONS.note}</span>`}
                            </span>
                            <span class="insights-otd-text">
                                <span class="insights-otd-song">${esc(s.title)}</span>
                                <span class="insights-otd-artist">${esc(Utils.dedupeArtists(s.artist))}</span>
                            </span>
                        </div>
                    `).join('')}
                </div>
            </div>`).join('');
        return `
            <div class="insights-card insights-otd">
                <div class="insights-card-head">
                    <h3>${t('On this day')}</h3>
                </div>
                <div class="insights-otd-list">${blocks}</div>
            </div>
        `;
    }

    timeAgo(isoString) {
        if (!isoString) return '';
        const date = new Date(isoString);
        const diff = Math.floor((new Date() - date) / 1000);
        if (diff < 60) return t('just now');
        const rtf = new Intl.RelativeTimeFormat(getLanguage(), { style: 'short' });
        if (diff < 3600) return rtf.format(-Math.floor(diff / 60), 'minute');
        if (diff < 86400) return rtf.format(-Math.floor(diff / 3600), 'hour');
        if (diff < 604800) return rtf.format(-Math.floor(diff / 86400), 'day');
        return date.toLocaleDateString(getLanguage());
    }

    // --- Wrapped Video Studio Modal (Remotion) ---

    async openWrappedStudio() {
        const st = this._wrappedState;
        st.open = true;
        this.ensureWrappedModal();
        const overlay = document.getElementById('wrapped-studio-overlay');
        overlay?.classList.remove('hidden');

        const res = await useInsightsService().getWrappedPeriods();
        if (res.error) {
            Utils.showToast(res.error.message || t('Could not load insights'), 'error');
            return;
        }
        st.periods = {
            years: res.value?.years || [],
            months: res.value?.months || [],
        };
        st.jobs = res.value?.jobs || [];

        if (!st.activeJobId && st.jobs.length) {
            const firstDoneOrRunning = st.jobs.find(j => j.status === 'running' || j.status === 'queued' || j.status === 'completed');
            if (firstDoneOrRunning) st.activeJobId = firstDoneOrRunning.id;
        }

        this.renderWrappedStudioBody();
        this.syncWrappedPolling();
    }

    _releaseWrappedVideo(container) {
        if (!container) return;
        container.querySelectorAll('video').forEach((vid) => {
            vid.pause();
            vid.removeAttribute('src');
            vid.load();
        });
    }

    resetSession() {
        this.closeWrappedStudio();
        this._tooltipAbort?.abort();
        this._tooltipAbort = null;
        this.currentView = null;
        this.selected.clear();
        this.history = [];
        this.allTimeOverview = null;
        this.viewMonth = null;
        this._artistCovers.clear();
        this._albumCovers.clear();
        this._wrappedState.periods = { years: [], months: [] };
        this._wrappedState.jobs = [];
        this._wrappedState.activeJobId = null;
        const container = document.getElementById('insights-view');
        if (container) container.innerHTML = '';
    }

    closeWrappedStudio() {
        const st = this._wrappedState;
        st.open = false;
        if (st.pollTimer) {
            clearInterval(st.pollTimer);
            st.pollTimer = null;
        }
        const overlay = document.getElementById('wrapped-studio-overlay');
        overlay?.classList.add('hidden');
        this._releaseWrappedVideo(overlay);
    }

    ensureWrappedModal() {
        if (document.getElementById('wrapped-studio-overlay')) return;
        const overlay = document.createElement('div');
        overlay.id = 'wrapped-studio-overlay';
        overlay.className = 'wrapped-modal-overlay hidden';
        overlay.setAttribute('data-part', 'modal');
        overlay.innerHTML = `
            <div class="wrapped-modal" role="dialog" aria-modal="true" aria-labelledby="wrapped-studio-title">
                <div class="wrapped-modal-head">
                    <div class="wrapped-modal-title-wrap">
                        <span class="wrapped-modal-icon">${ICONS.film}</span>
                        <div>
                            <h2 id="wrapped-studio-title">${t('Wrapped Video Studio')}</h2>
                            <p>${t('Dynamic, music-synced recap videos rendered from your Rainy library.')}</p>
                        </div>
                    </div>
                    <button type="button" class="wrapped-close-btn" id="wrapped-studio-close" aria-label="${esc(t('Close'))}">${ICONS.close}</button>
                </div>
                <div class="wrapped-modal-body" id="wrapped-studio-body">
                    <div class="insights-loading">${t('Loading…')}</div>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) this.closeWrappedStudio();
        });
        document.getElementById('wrapped-studio-close')?.addEventListener('click', () => this.closeWrappedStudio());
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this._wrappedState.open) this.closeWrappedStudio();
        });
    }

    formatWrappedPeriodOption(periodType, item) {
        const lang = getLanguage();
        if (periodType === 'month') {
            const label = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric' })
                .format(new Date(item.year, item.month - 1, 1));
            const cap = label.charAt(0).toUpperCase() + label.slice(1);
            return `${cap} · ${Utils.formatHumanDuration(item.seconds)} (${t('{count} plays', { count: item.plays })})`;
        }
        return `${item.year} · ${Utils.formatHumanDuration(item.seconds)} (${t('{count} plays', { count: item.plays })})`;
    }

    wrappedStyleLabel(styleId) {
        const map = {
            auto: t('Auto (Dynamic)'),
            kinetic: 'Pulse Vivid',
            vinyl: 'Editorial Magazine',
            zine: 'Chromatic Pop',
            glass: 'Aura Glow',
            tape: 'Noir Cinema',
        };
        return map[styleId] || styleId;
    }

    renderWrappedStudioBody() {
        const body = document.getElementById('wrapped-studio-body');
        if (!body) return;
        const st = this._wrappedState;
        const list = st.periodType === 'month' ? st.periods.months : st.periods.years;
        const optionsHtml = list.length ? list.map((item) => {
            const val = st.periodType === 'month' ? `${item.year}-${item.month}` : String(item.year);
            return `<option value="${esc(val)}">${esc(this.formatWrappedPeriodOption(st.periodType, item))}</option>`;
        }).join('') : `<option value="">${esc(t('No listening yet'))}</option>`;

        const styles = ['auto', 'kinetic', 'vinyl', 'zine', 'glass', 'tape'];
        const styleOptions = styles.map((s) =>
            `<option value="${s}"${st.style === s ? ' selected' : ''}>${esc(this.wrappedStyleLabel(s))}</option>`
        ).join('');

        const activeJob = st.jobs.find(j => j.id === st.activeJobId) || null;
        const isBusy = st.jobs.some(j => j.status === 'queued' || j.status === 'running');

        const historyRows = st.jobs.length ? st.jobs.map((j) => {
            const isActive = j.id === st.activeJobId;
            const pLabel = j.metadata?.periodLabel || (j.month ? `${j.year}-${String(j.month).padStart(2, '0')}` : String(j.year));
            const statusText = j.status === 'completed'
                ? (j.duration_sec ? `${Math.round(j.duration_sec)}s` : t('Ready'))
                : j.status === 'failed'
                    ? t('Failed')
                    : `${j.progress}%`;
            return `
                <div class="wrapped-job-row${isActive ? ' is-active' : ''}" data-job-id="${j.id}">
                    <button type="button" class="wrapped-job-select" data-select-job="${j.id}">
                        <span class="wrapped-job-main">
                            <span class="wrapped-job-title">${esc(pLabel)}</span>
                            <span class="wrapped-job-meta">${esc(j.aspect === 'landscape' ? '16:9' : '9:16')} · ${esc(this.wrappedStyleLabel(j.metadata?.themeId || j.style))}</span>
                        </span>
                        <span class="wrapped-job-status is-${esc(j.status)}">${esc(statusText)}</span>
                    </button>
                    <button type="button" class="wrapped-job-del" data-del-job="${j.id}" aria-label="${esc(t('Delete'))}">${ICONS.trash}</button>
                </div>
            `;
        }).join('') : `<div class="insights-empty">${t('No rendered videos yet')}</div>`;

        this._releaseWrappedVideo(body);
        body.innerHTML = `
            <div class="wrapped-studio-grid">
                <div class="wrapped-controls">
                    <div class="wrapped-field">
                        <label>${t('Timeframe')}</label>
                        <div class="wrapped-segmented">
                            <button type="button" class="wrapped-seg-btn${st.periodType === 'month' ? ' active' : ''}" data-ptype="month">${t('Month')}</button>
                            <button type="button" class="wrapped-seg-btn${st.periodType === 'year' ? ' active' : ''}" data-ptype="year">${t('Year')}</button>
                        </div>
                    </div>

                    <div class="wrapped-field">
                        <label for="wrapped-period-select">${t('Select period')}</label>
                        <select id="wrapped-period-select" class="form-input wrapped-select">${optionsHtml}</select>
                    </div>

                    <div class="wrapped-field">
                        <label>${t('Format')}</label>
                        <div class="wrapped-segmented">
                            <button type="button" class="wrapped-seg-btn${st.aspect === 'vertical' ? ' active' : ''}" data-aspect="vertical">9:16 · ${t('Vertical')}</button>
                            <button type="button" class="wrapped-seg-btn${st.aspect === 'landscape' ? ' active' : ''}" data-aspect="landscape">16:9 · ${t('Widescreen')}</button>
                        </div>
                    </div>

                    <div class="wrapped-field">
                        <label for="wrapped-style-select">${t('Visual style')}</label>
                        <select id="wrapped-style-select" class="form-input wrapped-select">${styleOptions}</select>
                    </div>

                    <div class="wrapped-cta-row">
                        <button type="button" class="insights-wrapped-launch-btn wrapped-generate-btn" id="wrapped-generate-btn" ${(!list.length || isBusy) ? 'disabled' : ''}>
                            ${ICONS.spark}
                            <span>${isBusy ? t('Rendering…') : t('Generate Video')}</span>
                        </button>
                    </div>

                    <div class="wrapped-history">
                        <div class="wrapped-history-head">${t('Generated videos')}</div>
                        <div class="wrapped-history-list">${historyRows}</div>
                    </div>
                </div>

                <div class="wrapped-stage" id="wrapped-studio-stage">
                    ${this.renderWrappedStageHtml(activeJob)}
                </div>
            </div>
        `;

        body.querySelectorAll('[data-ptype]').forEach(btn => {
            btn.addEventListener('click', () => {
                st.periodType = btn.dataset.ptype;
                this.renderWrappedStudioBody();
            });
        });
        body.querySelectorAll('[data-aspect]').forEach(btn => {
            btn.addEventListener('click', () => {
                st.aspect = btn.dataset.aspect;
                this.renderWrappedStudioBody();
            });
        });
        document.getElementById('wrapped-style-select')?.addEventListener('change', (e) => {
            st.style = e.target.value;
        });
        document.getElementById('wrapped-generate-btn')?.addEventListener('click', () => this.triggerWrappedRender(false));
        body.querySelectorAll('[data-select-job]').forEach(btn => {
            btn.addEventListener('click', () => {
                st.activeJobId = parseInt(btn.dataset.selectJob, 10);
                this.renderWrappedStudioBody();
            });
        });
        body.querySelectorAll('[data-del-job]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const jid = parseInt(btn.dataset.delJob, 10);
                const r = await useInsightsService().deleteWrappedJob(jid);
                if (!r.error) {
                    st.jobs = st.jobs.filter(j => j.id !== jid);
                    if (st.activeJobId === jid) st.activeJobId = st.jobs[0]?.id || null;
                    this.renderWrappedStudioBody();
                }
            });
        });
        document.getElementById('wrapped-remix-btn')?.addEventListener('click', () => this.triggerWrappedRender(true));
    }

    renderWrappedStageHtml(job) {
        if (!job) {
            return `
                <div class="wrapped-stage-empty">
                    <span class="wrapped-stage-icon">${ICONS.film}</span>
                    <h3>${t('Ready to roll')}</h3>
                    <p>${t('Pick a month or year and Rainy will direct a custom video set to the songs you played most.')}</p>
                </div>
            `;
        }

        if (job.status === 'queued' || job.status === 'running') {
            return `
                <div class="wrapped-stage-progress">
                    <div class="wrapped-progress-pct">${job.progress || 0}%</div>
                    <div class="wrapped-progress-track">
                        <div class="wrapped-progress-fill" style="width:${Math.max(4, job.progress || 0)}%"></div>
                    </div>
                    <div class="wrapped-progress-msg">${esc(job.message || t('Rendering your Wrapped video…'))}</div>
                    <p class="wrapped-progress-hint">${t('Extracting soundtrack hooks & rendering frames with Remotion…')}</p>
                </div>
            `;
        }

        if (job.status === 'failed') {
            return `
                <div class="wrapped-stage-empty">
                    <span class="wrapped-stage-icon">${ICONS.film}</span>
                    <h3>${t('Render failed')}</h3>
                    <p>${esc(job.error || t('Something went wrong while rendering.'))}</p>
                </div>
            `;
        }

        const svc = useInsightsService();
        const streamUrl = svc.getWrappedVideoUrl(job.id, false);
        const downloadUrl = svc.getWrappedVideoUrl(job.id, true);
        const isVertical = job.aspect !== 'landscape';
        const tracks = job.metadata?.tracks || [];
        const trackChips = tracks.length ? `
            <div class="wrapped-soundtrack-chips">
                <span class="wrapped-soundtrack-lbl">${t('Soundtrack')}</span>
                ${tracks.map(tr => `<span class="wrapped-track-chip">♪ ${esc(tr.title)}</span>`).join('')}
            </div>
        ` : '';

        return `
            <div class="wrapped-player-wrap${isVertical ? ' is-vertical' : ' is-landscape'}">
                <video class="wrapped-video-el" src="${esc(streamUrl)}" controls playsinline preload="metadata"></video>
            </div>
            ${trackChips}
            <div class="wrapped-stage-actions">
                <a class="insights-wrapped-launch-btn" href="${esc(downloadUrl)}" download>
                    ${ICONS.download}
                    <span>${t('Download MP4')}</span>
                </a>
                <button type="button" class="wrapped-secondary-btn" id="wrapped-remix-btn">
                    ${ICONS.spark}
                    <span>${t('Remix Style')}</span>
                </button>
            </div>
        `;
    }

    async triggerWrappedRender(remix = false) {
        const st = this._wrappedState;
        const select = document.getElementById('wrapped-period-select');
        const rawVal = select?.value;
        if (!rawVal) return;

        let year;
        let month = null;
        if (st.periodType === 'month') {
            const [y, m] = rawVal.split('-').map(Number);
            year = y;
            month = m;
        } else {
            year = parseInt(rawVal, 10);
        }

        const allThemes = ['kinetic', 'vinyl', 'zine', 'glass', 'tape'];
        let chosenStyle = st.style;
        if (remix) {
            const activeJob = st.jobs.find(j => j.id === st.activeJobId);
            const prevTheme = activeJob?.metadata?.themeId || activeJob?.style;
            const others = allThemes.filter(th => th !== prevTheme);
            chosenStyle = others[Math.floor(Math.random() * others.length)] || 'auto';
        }

        const payload = {
            period_type: st.periodType,
            year,
            month,
            aspect: st.aspect,
            style: chosenStyle,
            language: getLanguage(),
            seed: Math.floor(Math.random() * 900000) + 1000,
        };

        const res = await useInsightsService().renderWrappedVideo(payload);
        if (res.error) {
            Utils.showToast(res.error.message || t('Could not start video render'), 'error');
            return;
        }
        const job = res.value?.job;
        if (job) {
            st.jobs = [job, ...st.jobs.filter(j => j.id !== job.id)];
            st.activeJobId = job.id;
            this.renderWrappedStudioBody();
            this.syncWrappedPolling();
        }
    }

    syncWrappedPolling() {
        const st = this._wrappedState;
        const hasActive = st.jobs.some(j => j.status === 'queued' || j.status === 'running');
        if (hasActive && st.open && !st.pollTimer) {
            st.pollTimer = setInterval(() => this.pollWrappedJobs(), 1500);
        } else if ((!hasActive || !st.open) && st.pollTimer) {
            clearInterval(st.pollTimer);
            st.pollTimer = null;
        }
    }

    async pollWrappedJobs() {
        const st = this._wrappedState;
        if (!st.open) return this.syncWrappedPolling();
        const activeIds = st.jobs.filter(j => j.status === 'queued' || j.status === 'running').map(j => j.id);
        if (!activeIds.length) return this.syncWrappedPolling();

        let changed = false;
        for (const id of activeIds) {
            const res = await useInsightsService().getWrappedJob(id);
            if (!res.error && res.value?.job) {
                const updated = res.value.job;
                const idx = st.jobs.findIndex(j => j.id === id);
                if (idx >= 0) {
                    const prev = st.jobs[idx];
                    if (prev.status !== updated.status || prev.progress !== updated.progress || prev.message !== updated.message) {
                        st.jobs[idx] = updated;
                        changed = true;
                    }
                }
            }
        }
        if (changed) {
            this.renderWrappedStudioBody();
        }
        this.syncWrappedPolling();
    }
}
