/**
 * Metropolis environment — navigate an infinite winding S-curved Neon River
 * through a living 360° cyberpunk megalopolis that literally evolves with the song!
 *
 *  - Sky            — 360° nocturnal storm clouds lit from below + distant coastal horizon
 *  - Island         — infinite winding mirror river & wet neon megalopolis ground
 *  - City           — 1,680 GPU-wrapped evolving skyscrapers (docks -> midtown -> cyber-gorge -> blackout -> overdrive!)
 *  - Citadel        — dual alternating Waterfront Peninsula twisted LED megaspires (160 units clear of every bridge!)
 *  - Infrastructure — elevated cable-stayed harp bridges (fly UNDER or OVER!) + curved East maglev express trains
 *  - Fountains      — 48 synchronized musical neon river water-jet arches dancing along both embankments
 *  - Billboards     — infinite riverfront holographic audio-reactive neon signage
 *  - Comets         — 36 curved 3D ribbon sky-comets & luminous Lissajous cyber-trails
 *  - Drones         — 2,400-drone synchronized 3D sky light show morphing across 5 sculptures
 *  - Traffic        — glowing cyber-riverboats with neon V-wakes, embankment traffic & aerial spinners
 *  - Weather        — camera-centered falling neon rain, urban mist, and rooftop fireworks
 *  - Beams          — 360° rooftop searchlights & summit laser canopies following the river bend
 *  - Camera         — butter-smooth 2-stage IMAX gimbal with 8 non-linear flight trajectories
 *  - Lyrics         — 3D holographic neon lyrics riding cleanly in the camera reading frame
 */
import { clamp, lerp, MIN_FLASH_GAP } from '@rainy/lightshow';
import { THREE, createGlobals, setLinear, blankTexture, rowsTexture } from './glsl.js';
import {
    LABEL_HEAT, PAL_COLS, speedFor, bakeEnvelopes, bakePalettes,
    droneFormFor, sectionPalettes, lastEvent, lastHits, riverCenterX,
} from './world.js';
import { Post } from './post.js';
import { Sky } from './sky.js';
import { Island } from './island.js';
import { Citadel } from './citadel.js';
import { City } from './city.js';
import { Infrastructure } from './infrastructure.js';
import { Fountains } from './fountains.js';
import { Billboards } from './billboards.js';
import { Drones } from './drones.js';
import { Comets } from './comets.js';
import { Traffic } from './traffic.js';
import { Weather } from './weather.js';
import { Beams } from './beams.js';
import { Cinematographer } from './camera.js';
import { skinFor } from './skins.js';
import { MetropolisLyrics, TextLine } from './lyrics.js';

const TIERS = [
    { levels: 5, speedBlur: true, beams: 1.0, anamorphic: 1.0 },
    { levels: 4, speedBlur: false, beams: 0.82, anamorphic: 0.7 },
    { levels: 3, speedBlur: false, beams: 0.55, anamorphic: 0.0 },
];
const TITLE_DUR = 3.2;

const RAIN_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>';
const CAM_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a8 8 0 1 0-14.8 0"/><path d="M12 2v3M2 12h3M19 12h3"/></svg>';

const CAM_MODES = [null, 'riverSkim', 'canyonGlide', 'helicopterOrbit', 'cometSoar', 'vertigoRiver'];

const UI_TEXT = {
    es: {
        rainTitle: 'Lluvia nocturna', rainOn: 'Lluvia activada', rainOff: 'Noche despejada',
        camTitle: 'Cámara aérea',
        camNames: ['Cámara automática', 'Rasante bajo puentes', 'Cañón fluvial', 'Órbita 360°', 'Caza de cometas', 'Vista cenital'],
    },
    ca: {
        rainTitle: 'Pluja nocturna', rainOn: 'Pluja activada', rainOff: 'Nit serena',
        camTitle: 'Càmera aèria',
        camNames: ['Càmera automàtica', 'Rasant sota ponts', 'Canyó fluvial', 'Òrbita 360°', 'Caça de cometes', 'Vista zenital'],
    },
    pl: {
        rainTitle: 'Nocny deszcz', rainOn: 'Deszcz włączony', rainOff: 'Bezchmurna noc',
        camTitle: 'Kamera drona',
        camNames: ['Kamera automatyczna', 'Lot pod mostami', 'Kanion rzeki', 'Orbita 360°', 'Pogoń za kometami', 'Widok z góry'],
    },
    en: {
        rainTitle: 'Night rain', rainOn: 'Rain on', rainOff: 'Clear night',
        camTitle: 'Drone camera',
        camNames: ['Auto director', 'Under-bridge skim', 'River canyon', '360° Orbit', 'Comet soar', 'Vertigo top-down'],
    },
};

export default class MetropolisEnvironment {
    constructor() {
        this.ctx = null;
        this.canvas = null;
        this.renderer = null;
        this.score = null;
        this.track = null;
        this.skin = skinFor('pop');
        this._palettes = null;
        this._textures = [];
        this._baked = undefined;
        this._bakedHue = -1;
        this._tier = -1;
        this._lowPower = false;
        this._w = 0;
        this._h = 0;
        this._aspect = 0;
        this._heat = 0.45;
        this._evolve = 0.5;
        this._rainSmooth = 0.62;
        this._rainEnabled = true;
        this._camIdx = 0;
        this._rainBtn = null;
        this._camBtn = null;
        this._dead = false;
        this._liveDrop = -1e3;
        this._dropAge = -1;
        this._hz = [0, 0, 0];
        this._still = false;
        this._lastSpark = 0;
        this._lightning = 0;
        this._lastLightningAt = -1;
        this._title = null;
        this._extra = [];
        this._p = new THREE.Vector3();
        this._fwd = new THREE.Vector3();
        this._up = new THREE.Vector3();
        this._colA = new THREE.Vector3();
        this._colB = new THREE.Vector3();
    }

    mount(ctx) {
        this.ctx = ctx;
        const el = document.createElement('canvas');
        el.className = 'ls-metropolis-canvas';
        ctx.root.appendChild(el);
        this.canvas = el;

        try {
            const renderer = new THREE.WebGLRenderer({
                canvas: el, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance',
            });
            if (!renderer.capabilities.isWebGL2) {
                renderer.forceContextLoss();
                renderer.dispose();
                el.width = 0;
                el.height = 0;
                el.remove();
                this.canvas = null;
                throw new Error('WebGL 2 is not available');
            }
            renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
            renderer.toneMapping = THREE.NoToneMapping;
            renderer.setPixelRatio(1);
            renderer.setClearColor(0x000000, 1);
            renderer.debug.onShaderError = (gl, program, vs, fs) => {
                const log = gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program);
                this._fail(new Error(`shader failed to compile: ${log}`));
            };
            this.renderer = renderer;
            this._onLost = (e) => {
                e.preventDefault();
                this._fail(new Error('WebGL context lost'));
            };
            el.addEventListener('webglcontextlost', this._onLost);
            this._motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

            const G = this.globals = createGlobals();
            this._blank = blankTexture(0, 0, 0, 0);
            G.uEnvA.value = G.uEnvB.value = G.uPal.value = this._blank;

            this.scene = new THREE.Scene();
            this.camera = new THREE.PerspectiveCamera(60, 1, 0.5, 2600);

            this.sky = new Sky(G);
            this.island = new Island(G);
            this.citadel = new Citadel(G);
            this.city = new City(G);
            this.infra = new Infrastructure(G);
            this.fountains = new Fountains(G);
            this.billboards = new Billboards(G);
            this.drones = new Drones(G);
            this.comets = new Comets(G);
            this.traffic = new Traffic(G);
            this.weather = new Weather(G);
            this.beams = new Beams(G);
            this.cine = new Cinematographer();
            this.family = ctx.ui.fontFamily;
            this.lyrics = new MetropolisLyrics(G, ctx.lyrics, this.family);

            this.scene.add(
                this.sky.mesh,
                this.island.mesh,
                this.citadel.group,
                this.city.mesh,
                this.infra.group,
                this.fountains.mesh,
                this.billboards.mesh,
                this.drones.mesh,
                this.comets.mesh,
                this.traffic.mesh,
                this.weather.group,
                this.beams.mesh,
                this.lyrics.frame,
            );

            this.post = new Post(renderer);
            this.citadel.setCover(this.track && this.track.cover);

            const lang = UI_TEXT[String(ctx.locale || 'en').slice(0, 2)] || UI_TEXT.en;
            if (ctx.ui && typeof ctx.ui.addButton === 'function') {
                this._camBtn = ctx.ui.addButton({
                    icon: CAM_ICON,
                    title: lang.camTitle,
                    pressed: false,
                    onClick: () => {
                        this._camIdx = (this._camIdx + 1) % CAM_MODES.length;
                        if (this._camBtn) this._camBtn.setPressed(this._camIdx !== 0);
                        if (ctx.ui.toast) ctx.ui.toast(lang.camNames[this._camIdx]);
                    },
                });
                this._rainBtn = ctx.ui.addButton({
                    icon: RAIN_ICON,
                    title: lang.rainTitle,
                    pressed: this._rainEnabled,
                    onClick: () => {
                        this._rainEnabled = !this._rainEnabled;
                        if (this._rainBtn) this._rainBtn.setPressed(this._rainEnabled);
                        if (ctx.ui.toast) ctx.ui.toast(this._rainEnabled ? lang.rainOn : lang.rainOff);
                    },
                });
            }
        } catch (err) {
            this.unmount();
            throw err;
        }
    }

    _fail(err) {
        if (this._dead) return;
        this._dead = true;
        this.ctx.fail(err);
    }

    _disposeWorld() {
        for (const tex of this._textures) tex.dispose();
        this._textures = [];
    }

    unmount() {
        this._dead = true;
        for (const btn of [this._camBtn, this._rainBtn]) if (btn) btn.remove();
        this._camBtn = this._rainBtn = null;
        const el = this.canvas;
        if (el && this._onLost) el.removeEventListener('webglcontextlost', this._onLost);
        this._onLost = null;
        this._disposeWorld();
        this._disposeTitle();
        if (this._blank) {
            this._blank.dispose();
            this._blank = null;
        }
        for (const part of [
            this.sky, this.island, this.citadel, this.city, this.infra, this.fountains,
            this.billboards, this.drones, this.comets, this.traffic, this.weather,
            this.beams, this.lyrics, this.post,
        ]) {
            if (part) part.dispose();
        }
        if (this.renderer) {
            this.renderer.dispose();
            this.renderer.forceContextLoss();
        }
        if (el) {
            el.width = 0;
            el.height = 0;
            el.remove();
        }
        this.canvas = null;
        this.renderer = null;
        this.post = null;
        this.scene = null;
        this.camera = null;
        this.globals = null;
        this.sky = this.island = this.citadel = this.city = this.infra = this.fountains = null;
        this.billboards = this.drones = this.comets = this.traffic = this.weather = this.beams = null;
        this.cine = this.lyrics = null;
        this.world = null;
        this._palettes = null;
        this.score = null;
        this.track = null;
        this.ctx = null;
        this._motion = null;
    }

    setScore(score) {
        this.score = score || null;
    }

    setTrack(track) {
        if (this._dead) return;
        this.track = track || null;
        if (this.citadel) this.citadel.setCover(this.track && this.track.cover);
    }

    onTrackChange() {
        if (!this.cine) return;
        this.cine.reset();
        this.beams.reset();
        this.drones.reset();
        this.weather.clearBursts();
        this._liveDrop = -1e3;
        this._lightning = 0;
        this._lastLightningAt = -1;
    }

    resize(cssW, cssH, { tier, lowPower, scale }) {
        if (this._dead || !this.renderer || !this.post) return;
        const w = Math.max(2, Math.round(cssW * scale));
        const h = Math.max(2, Math.round(cssH * scale));
        if (w === this._w && h === this._h && tier === this._tier && lowPower === this._lowPower) return;
        this._w = w;
        this._h = h;
        this._tier = tier;
        this._lowPower = lowPower;
        const q = lowPower ? 2 : clamp(tier, 0, 2);
        this.renderer.setSize(w, h, false);
        this.post.setSize(w, h, TIERS[q]);
        this.camera.aspect = w / h;
        this.sky.setQuality(q);
        this.city.setQuality(q);
        this.drones.setQuality(q);
        this.comets.setQuality(q);
        this.traffic.setQuality(q);
        this.weather.setQuality(q);
    }

    get lyricsOn() {
        return !!(this.lyrics && this.lyrics.visible && this.lyrics.ready);
    }

    dropLyrics() {
        if (this.lyrics) this.lyrics.show(false);
    }

    hudAxis() {
        return null;
    }

    _syncWorld(S) {
        const score = S.F.scripted ? this.score : null;
        const sig = S.paletteSig || String(Math.round(S.accentHue));
        if (score === this._baked && (!score || sig === this._bakedHue)) return;
        this._baked = score;
        this._bakedHue = sig;
        this._disposeWorld();
        this.cine.reset();
        this.beams.reset();
        this.drones.reset();
        this.weather.clearBursts();
        const G = this.globals;
        if (!score) {
            G.uEnvA.value = G.uEnvB.value = G.uPal.value = this._blank;
            G.uScored.value = 0;
            G.uDuration.value = 1;
            G.uU.value = speedFor(120);
            this._palettes = null;
            return;
        }
        const env = bakeEnvelopes(score);
        const palettes = sectionPalettes(score, S.accentHue, {
            paletteMode: S.paletteMode,
            coverPalette: S.coverPalette,
            hueShift: S.dna ? S.dna.hueShift : 0,
        });
        const pal = bakePalettes(score, palettes, env.rows);
        const a = rowsTexture(env.a, 1, env.rows);
        const b = rowsTexture(env.b, 1, env.rows);
        const p = rowsTexture(pal, PAL_COLS, env.rows);
        this._textures.push(a, b, p);
        G.uEnvA.value = a;
        G.uEnvB.value = b;
        G.uPal.value = p;
        G.uScored.value = 1;
        G.uDuration.value = Math.max(1, score.duration);
        G.uU.value = speedFor(score.tempo);
        this._palettes = palettes;
    }

    update(S) {
        if (this._dead) return;
        this._syncWorld(S);
        const { F, dt, prefs } = S;
        const G = this.globals;
        const P = S.palette;
        const score = this._baked;
        const t = score ? S.t : S.now % 1800;
        const U = G.uU.value;
        const travel = t * U;
        const label = (F.section && F.section.label) || 'verse';
        const skin = this.skin = skinFor((F.profile && F.profile.genre) || 'pop');
        const q = TIERS[this._lowPower ? 2 : clamp(this._tier, 0, 2)];
        this._still = prefs.reduceFlashing || !!(this._motion && this._motion.matches);

        // ---- Shared globals ----
        G.uT.value = t;
        G.uNow.value = S.now % 3600;
        G.uTravel.value = travel;
        G.uDim.value = S.dim;
        G.uKick.value = S.pulse.k;
        G.uSnare.value = S.pulse.s;
        G.uHat.value = Math.max(S.pulse.h, (F.hatDensity || 0) * 0.45);
        G.uRms.value = F.bands.rms;
        G.uSub.value = F.bands.sub;
        G.uBass.value = F.bands.bass;
        G.uMid.value = F.bands.mid;
        G.uHigh.value = F.bands.high;
        G.uAir.value = F.bands.air;
        G.uHarm.value = F.bands.harm;
        G.uBuild.value = F.buildProgress || 0;
        G.uStop.value = F.stopDepth || 0;
        G.uFogK.value = skin.fog;
        G.uBeat.value = F.beat || 0;
        G.uBar.value = F.bar || 0;

        const smoothRate = F.jumped ? 1 : 1 - Math.exp(-dt / 0.55);
        this._heat = lerp(this._heat, LABEL_HEAT[label] ?? 0.45, smoothRate);
        G.uHeat.value = this._heat;
        const targetEvolve = clamp(0.28 + 0.48 * this._heat + 0.34 * F.bands.rms + 0.2 * (F.buildProgress || 0), 0.2, 1.0);
        this._evolve = lerp(this._evolve, targetEvolve, F.jumped ? 1 : 1 - Math.exp(-dt / 0.8));
        G.uEvolve.value = this._evolve;

        const targetRain = this._rainEnabled ? clamp(skin.rain * (0.7 + 0.5 * this._heat), 0, 1) : 0;
        this._rainSmooth = lerp(this._rainSmooth, targetRain, F.jumped ? 1 : 1 - Math.exp(-dt / 0.8));
        G.uRain.value = this._rainSmooth;

        setLinear(G.uPalA.value, P.a);
        setLinear(G.uPalB.value, P.b);
        setLinear(G.uPalC.value, P.c);
        setLinear(G.uPalW.value, P.w);
        setLinear(G.uDeep.value, P.deep);

        const next = this._palettes && F.nextSection ? this._palettes[F.nextSection.idx] : null;
        const near = next ? clamp(1 - (F.nextIn - 1) / 9, 0, 1) : 0;
        const hz = this._hz;
        for (let i = 0; i < 3; i++) hz[i] = lerp(lerp(P.deep[i], P.a[i], 0.56), next ? next.a[i] : P.a[i], near * near);
        setLinear(G.uHorizon.value, hz);

        // ---- Musical events ----
        let drop = score ? lastEvent(score, 'drop', t, 6) : null;
        const impact = score ? lastEvent(score, 'impact', t, 3) : null;
        for (const ev of F.events) {
            if (ev.type === 'drop') {
                S.flash(1, P.w);
                S.burst(1);
                if (!score) this._liveDrop = t;
            } else if (ev.type === 'impact') {
                S.flash(0.45, P.w);
                S.burst(0.5);
            } else if (ev.type === 'riser') {
                S.burst(0.28);
            }
        }
        if (!score && t - this._liveDrop < 6) drop = { t: this._liveDrop };
        const dropAge = drop ? t - drop.t : -1;
        if (S.running && label === 'drop' && F.hits.s >= 0.5) {
            S.flash(0.15 * S.I * F.hits.s * skin.lightning, P.w);
        }

        const kicks = score ? lastHits(score, 'k', t, 4) : null;
        for (let i = 0; i < 4; i++) {
            G.uRing.value[i].set(kicks ? kicks[i][0] : -1e3, kicks ? kicks[i][1] * S.I : 0, 0, 0);
        }
        G.uShock.value.set(drop ? drop.t : -1e3, drop ? 1 : 0, 0, 0);

        // ---- Scroll infinite river world ----
        this.island.scroll(travel);
        this.island.uniforms.uWetness.value = skin.wetness;
        this.infra.update(travel);
        this.city.uniforms.uHeightScale.value = skin.heightScale;
        this.city.uniforms.uDensity.value = skin.density;
        this.city.uniforms.uNeonGain.value = skin.neonGain;
        this.city.uniforms.uWarmMix.value = skin.warmMix;
        this.billboards.uniforms.uBoardGain.value = skin.billboards * (this._lowPower ? 0.65 : 1);
        this.billboards.syncCover(this.citadel);
        this.traffic.uniforms.uTraffic.value = skin.traffic;

        const skyU = this.sky.uniforms;
        skyU.uStars.value = skin.stars;
        skyU.uClouds.value = skin.clouds;
        const bright = F.bands.bright ?? F.bands.high;
        skyU.uEnergy.value = lerp(skyU.uEnergy.value, (F.bands.rms * 0.78 + bright * 0.22) * (0.45 + this._heat), 1 - Math.exp(-dt / 0.4));
        // Rate-limit sky lightning to WCAG 2.3.1 (<= 3 Hz), matching the conductor's flash cap.
        this._lightning *= Math.exp(-dt / 0.14);
        if (S.running && label === 'drop' && F.hits.s >= 0.45 && S.now - this._lastLightningAt >= MIN_FLASH_GAP) {
            this._lastLightningAt = S.now;
            this._lightning = Math.max(this._lightning, F.hits.s * S.I * skin.lightning * (prefs.reduceFlashing ? 0.25 : 1));
        } else if (F.jumped || label !== 'drop') {
            this._lightning = 0;
        }
        skyU.uLightning.value = this._lightning;

        // ---- Butter-Smooth IMAX Navigating River Camera ----
        const pose = this.cine.update(S, {
            fly: skin.fly,
            low: skin.low,
            still: this._still,
            dropAge,
            travel,
            override: CAM_MODES[this._camIdx],
        });
        const cam = this.camera;
        cam.position.set(pose.x, pose.y, pose.z);
        cam.up.set(0, 1, 0);
        cam.lookAt(pose.lx, pose.ly, pose.lz);
        cam.rotateZ(pose.roll);
        if (Math.abs(cam.fov - pose.fov) > 0.01) {
            cam.fov = pose.fov;
            cam.updateProjectionMatrix();
        } else if (cam.aspect !== this._aspect) {
            cam.updateProjectionMatrix();
        }
        this._aspect = cam.aspect;
        this.sky.follow(cam);
        this._dropAge = dropAge;

        // ---- 3D Sky-Drone Swarm & Fireworks ----
        const fovRad = (cam.fov * Math.PI) / 180;
        const ppu = this._h / (2 * Math.tan(fovRad / 2));
        this.drones.update(t, droneFormFor(label, S.phrase), F.jumped, ppu, skin.drones * (this._lowPower ? 0.7 : 1));
        this.weather.update(this._rainSmooth * (this._lowPower ? 0.55 : 1), ppu);
        const rxAhead = riverCenterX(travel + 120);
        if (drop && dropAge < 5) this._burstAt(0, drop.t, [rxAhead, 118, -120], P.w, 1.1, 3.2);
        if (impact) this._burstAt(1, impact.t, [rxAhead + 32, 92, -145], P.a, 0.72, 2.2);

        // ---- 3D Lyrics, Peninsula Citadels & Tower-Anchored Lasers ----
        const ly = this.lyrics;
        ly.show(S.lyricsOn);
        ly.update(S, cam, { bottom: Math.min(this.ctx.ui.safeArea().bottom, 0.45), still: this._still });
        this.citadel.update(travel, F.bar || 0, ly.interlude > 0.05 ? ly.progress : 0);

        // Collect ONLY visible/ahead album-cover Citadel towers (sorted nearest-first) so beams
        // visibly erupt from the iconic cover towers and NEVER shoot across the lens from behind!
        const citadels = this.citadel.towers
            .filter((tw) => tw.g.position.z < 35 && tw.g.position.z > -460)
            .sort((a, b) => Math.abs(a.g.position.z) - Math.abs(b.g.position.z))
            .map((tw) => ({
                crown: [tw.g.position.x, 114, tw.g.position.z],
                collar: [tw.g.position.x, 66, tw.g.position.z],
                spire: [tw.g.position.x, 155, tw.g.position.z],
            }));
        const pylons = [];
        for (const bg of this.infra.bridges) {
            if (bg.position.z > 10 || bg.position.z < -280) continue;
            pylons.push([bg.position.x - 29.5, 62, bg.position.z], [bg.position.x + 29.5, 62, bg.position.z]);
        }

        const extra = this._extra;
        extra.length = 0;
        const f = ly.focus;
        if (f && citadels.length > 0) {
            // Lyric follow-spots fire strictly from the album-cover Citadel towers!
            const tone = f.flip ? P.b : P.a, other = f.flip ? P.a : P.b;
            const kick = prefs.reduceFlashing ? 0.25 * S.pulse.k : S.pulse.k;
            const a = (f.held ? 0.48 : 0.34) * f.strength * (0.7 + 0.5 * kick) * Math.max(S.dim, 0.5);
            const sources = [citadels[0].crown, (citadels[1] && citadels[1].crown) || citadels[0].collar];
            [tone, other].forEach((col, i) => {
                const o = sources[i];
                const dx = f.x - o[0], dy = f.y - o[1], dz = f.z - o[2];
                const len = Math.hypot(dx, dy, dz) || 1;
                extra.push({ o, d: [dx / len, dy / len, dz / len], len, w: f.held ? 0.16 : 0.24, c: col, a });
            });
            this.island.uniforms.uPool.value.set(f.x, f.z, 18, 0.38 * f.strength * Math.max(S.dim, 0.5));
            setLinear(this.island.uniforms.uPoolCol.value, [(tone[0] + other[0]) / 2, (tone[1] + other[1]) / 2, (tone[2] + other[2]) / 2]);
        } else {
            this.island.uniforms.uPool.value.w = 0;
        }

        const hot = label === 'drop' || label === 'chorus';
        const on = ly.onset;
        if (S.running && on && hot && S.I > 0.5 && S.now - this._lastSpark > 0.2 && ((on.hit && on.strong) || on.held)) {
            this._lastSpark = S.now;
            this.weather.burst(t, [on.x, on.y, on.z], on.held ? P.b : P.w, 0.35, 1.0, 0.6);
        }
        const cue = ly.cue;
        if (S.running && cue && S.I > 0.4) {
            if (cue.type === 'slam') S.flash(0.22 * S.I, P.w);
            else if (cue.type === 'flicker') S.blind(0.4 * S.I);
            else if (cue.type === 'break') S.blind(0.5 * S.I);
        }

        this.beams.update(S, { on: !prefs.disableLasers, amount: skin.beams * q.beams, citadels, pylons, extra });
        this._syncTitle(t, score, P, cam);
    }

    _disposeTitle() {
        if (this._title) for (const line of this._title.lines) line.dispose();
        this._title = null;
    }

    _syncTitle(t, score, P, cam) {
        const track = this.track;
        const want = !!(score && track && track.title && t >= 0 && t < TITLE_DUR);
        const key = want ? `${track.title}|${track.artist}` : '';
        if (!want || (this._title && this._title.key !== key)) this._disposeTitle();
        if (!want) return;
        if (!this._title) {
            const words = (text) => text.trim().split(/\s+/).filter(Boolean).map((w) => ({ text: w, s: 0, e: 0 }));
            const lines = [new TextLine(this.globals, words(track.title), { family: this.family, maxEm: 12, plain: true, caps: true, poster: true })];
            if (track.artist) lines.push(new TextLine(this.globals, words(track.artist), { family: this.family, maxEm: 22, weight: 600, plain: true, layers: 3 }));
            for (const line of lines) this.scene.add(line.mesh);
            this._title = { key, lines };
        }
        const alpha = clamp(t / 0.55, 0, 1) * clamp((TITLE_DUR - t) / 0.65, 0, 1) * (1 - clamp(this.lyrics.busy, 0, 1));
        cam.updateMatrixWorld();
        const fwd = this._fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
        const dist = lerp(38, 22, clamp(t / TITLE_DUR, 0, 1));
        const pos = this._p.copy(cam.position).addScaledVector(fwd, dist);
        const [title, artist] = this._title.lines;
        const unit = Math.min(18 / title.w, 4.8 / title.h);
        title.mesh.position.copy(pos);
        title.mesh.quaternion.copy(cam.quaternion);
        title.mesh.scale.setScalar(unit);
        title.uniforms.uAlpha.value = alpha;
        title.uniforms.uStill.value = this._still ? 1 : 0;
        title.tint(setLinear(this._colA, P.a), setLinear(this._colB, P.b), this.globals.uPalC.value);
        if (artist) {
            const au = Math.min(14 / artist.w, 1.9 / artist.h);
            const up = this._up.set(0, -(title.h * unit) / 2 - 1.4, 0).applyQuaternion(cam.quaternion);
            artist.mesh.position.copy(pos).add(up);
            artist.mesh.quaternion.copy(cam.quaternion);
            artist.mesh.scale.setScalar(au);
            artist.uniforms.uAlpha.value = alpha * 0.82;
            artist.uniforms.uStill.value = this._still ? 1 : 0;
            artist.tint(this._colB, this._colA, this.globals.uPalC.value);
        }
    }

    _burstAt(slot, t, pos, rgb, power, life) {
        const u = this.weather.sparkU;
        u.uBurst.value[slot].set(t, power, life, 1.2);
        u.uBurstPos.value[slot].set(pos[0], pos[1], pos[2]);
        setLinear(u.uBurstCol.value[slot], rgb);
    }

    render(S) {
        if (this._dead || !this.post.sceneTarget) return;
        const u = this.post.uniforms;
        const prefs = S.prefs;
        const q = TIERS[this._lowPower ? 2 : clamp(this._tier, 0, 2)];
        const soft = prefs.showBgBlur && !prefs.lowPower;
        const hit = this._dropAge >= 0 ? Math.exp(-this._dropAge * 2) : 0;
        u.uNow.value = S.now % 60;
        u.uBloom.value = (soft ? 0.56 : 0.44) * (0.72 + 0.42 * S.I);
        u.uAnam.value = (this._lowPower ? 0 : this.skin.anamorphic * q.anamorphic) * (0.7 + 0.45 * S.I);
        u.uSoft.value = soft ? 0.24 : 0;
        u.uExposure.value = 0.98 + 0.2 * hit;
        u.uCA.value = this._still ? 0 : 0.005 * S.pulse.k * S.I + 0.025 * hit;
        u.uSpeed.value = this._still ? 0 : clamp((S.F.buildProgress || 0) * 0.65 + 0.6 * hit, 0, 1);
        u.uFlash.value = S.flashAmt;
        setLinear(u.uFlashCol.value, S.flashColor);
        u.uBlind.value = S.blinderAmt * S.dim;
        setLinear(u.uBlindCol.value, S.palette.w);
        this.post.render(this.scene, this.camera);
    }
}
