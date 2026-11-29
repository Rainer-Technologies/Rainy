/**
 * Metropolis Butter-Smooth Navigating River IMAX Gimbal Camera.
 *
 * Continuously navigates forward along the infinite S-curved Neon River while
 * exploring the evolving 360° megalopolis with 8 non-linear collision-free rigs:
 *  - riverSkim       (intro/breakdown): silky low hover at y=7.4 swooping cleanly UNDER bridges!
 *  - canyonGlide     (verse): smooth banked flight OVER bridges through billboards & fountains
 *  - helicopterOrbit (verse/chorus): sweeping 360° aerial orbit around the evolving river bend
 *  - citadelHelix    (build): rising helix ascending out of the surging cyber-gorge
 *  - skylineBarrel   (drop): exhilarating butter-smooth banked arc across rooftops & sky-comets
 *  - vertigoRiver    (chorus/drop): bird's-eye top-down architectural glide over the winding river
 *  - cometSoar       (drop/chorus): soaring high right through the 3D sky-comets & drone swarm
 *  - rooftopDrift    (verse/outro): dreamy glide skimming above an endless ocean of lit rooftops
 *
 * Filtered through a 2-stage critically damped IMAX gimbal (C1 velocity-continuous,
 * zero overshoot, zero teleports, zero harsh 61 Hz vibration!).
 */
import { clamp, lerp, smooth } from '@rainy/lightshow';
import { riverCenterX, riverSlopeX } from './world.js';

const pose = (x, y, z, lx, ly, lz, roll, fov) => ({ x, y, z, lx, ly, lz, roll, fov });

/** Intro / Breakdown: silky low river skim at y=7.4 swooping right UNDER the y=16.5 harp bridges! */
function riverSkim(F, o) {
    const tr = o.travel;
    const rx = riverCenterX(tr);
    const rxAhead = riverCenterX(tr + 85);
    const sway = 4.5 * Math.sin(F.t * 0.22);
    const slope = riverSlopeX(tr);
    const bank = clamp(-slope * 0.08 * o.fly, -0.09, 0.09);
    return pose(rx + sway, 7.2 + 1.4 * Math.sin(F.t * 0.3), 0, rxAhead, 18, -85, bank, 60);
}

/** Verse: banked mid-canyon flight gliding cleanly OVER bridge decks & musical river fountains. */
function canyonGlide(F, o) {
    const tr = o.travel;
    const rx = riverCenterX(tr);
    const rxAhead = riverCenterX(tr + 100);
    const sway = 9.5 * Math.sin(F.t * 0.24 + o.variant);
    const slope = riverSlopeX(tr);
    const bank = clamp((-slope * 0.14 - 0.07 * Math.cos(F.t * 0.24 + o.variant)) * o.fly, -0.18, 0.18);
    return pose(rx + sway, 30 + 6 * Math.sin(F.t * 0.2), 0, rxAhead, 32, -100, bank, 64);
}

/** Wide 360° helicopter panorama orbiting gracefully around the moving river bend! */
function helicopterOrbit(F, o) {
    const dir = o.variant % 2 ? -1 : 1;
    const focusZ = -115;
    const focusX = riverCenterX(o.travel - focusZ);
    const a = dir * (F.t * 0.07) + 0.55 + o.variant * 1.2;
    const r = 156 + 22 * Math.sin(F.t * 0.09);
    const y = 128 + 14 * Math.sin(F.t * 0.11) - 10 * o.low;
    return pose(
        focusX + Math.cos(a) * r, y, focusZ + Math.sin(a) * r,
        focusX, 38, focusZ,
        -0.035 * dir * o.fly, 58,
    );
}

/** Build-up: silky helical climb ascending out of the surging cyber-gorge into the storm clouds! */
function citadelHelix(F, o) {
    const p = smooth(clamp(F.buildProgress, 0, 1));
    const dir = o.variant % 2 ? -1 : 1;
    const focusZ = -90;
    const focusX = riverCenterX(o.travel - focusZ);
    const a = dir * (F.t * 0.22 + o.variant);
    const r = lerp(22, 68, p);
    const y = lerp(26, 114, p);
    return pose(
        focusX + Math.cos(a) * r, y, focusZ + Math.sin(a) * r * 0.65,
        riverCenterX(o.travel + 150), lerp(36, 70, p), -150,
        -0.1 * dir * o.fly, lerp(60, 74, p * p),
    );
}

/** Drop: exhilarating, butter-smooth aerial banking drift soaring across the blazing megalopolis! */
function skylineBarrel(F, o) {
    const dir = o.variant % 2 ? -1 : 1;
    const focusZ = -110;
    const focusX = riverCenterX(o.travel - focusZ);
    const w = F.t * 0.13 * dir + o.variant * 1.1;
    const r = 128 + 34 * Math.sin(w * 0.7);
    const x = focusX + Math.cos(w) * r;
    const z = focusZ + Math.sin(w) * r * 0.75;
    const y = 114 + 18 * Math.sin(w * 1.2);
    const roll = (-0.18 * dir * Math.cos(w * 0.7) - 0.08 * dir) * o.fly;
    return pose(x, y, z, riverCenterX(o.travel + 155), 48, -155, roll, 66);
}

/** Iconic ultra-smooth bird's-eye top-down architectural glide tracking over the winding neon river! */
function vertigoRiver(F, o) {
    const focusZ = -95;
    const focusX = riverCenterX(o.travel - focusZ);
    const w = F.t * 0.08 + o.variant;
    const ox = 28 * Math.sin(w);
    const oz = 24 * Math.cos(w * 0.7);
    const y = 176 + 12 * Math.sin(F.t * 0.09);
    return pose(focusX + ox, y, focusZ + oz, focusX, 8, focusZ - 14, 0.05 * Math.sin(w), 60);
}

/** High-altitude soaring flight weaving through the 3D sky-comets & 2,400-drone sculptures! */
function cometSoar(F, o) {
    const dir = o.variant % 2 ? -1 : 1;
    const focusZ = -120;
    const focusX = riverCenterX(o.travel - focusZ);
    const w = F.t * 0.11 * dir + o.variant;
    const r = 118 + 24 * Math.cos(w * 0.8);
    const y = 132 + 20 * Math.sin(w * 1.1);
    return pose(
        focusX + Math.cos(w) * r, y, focusZ + Math.sin(w) * r * 0.75,
        riverCenterX(o.travel + 165), 76, -165,
        -0.12 * dir * o.fly, 64,
    );
}

/** Dreamy cinematic glide skimming smoothly above an endless ocean of lit skyscraper rooftops! */
function rooftopDrift(F, o) {
    const dir = o.variant % 2 ? -1 : 1;
    const rx = riverCenterX(o.travel);
    const w = F.t * 0.07 * dir + o.variant * 1.3;
    const x = rx + 115 * Math.sin(w);
    const y = 132 + 10 * Math.sin(w * 1.5);
    return pose(x, y, 20 * Math.cos(w), riverCenterX(o.travel + 170), 54, -170, -0.04 * dir * o.fly, 58);
}

export const RIGS = {
    riverSkim, canyonGlide, helicopterOrbit, citadelHelix,
    skylineBarrel, vertigoRiver, cometSoar, rooftopDrift,
};

const TABLE = {
    intro:     ['riverSkim'],
    verse:     ['canyonGlide', 'helicopterOrbit', 'riverSkim', 'rooftopDrift'],
    build:     ['citadelHelix'],
    chorus:    ['helicopterOrbit', 'cometSoar', 'vertigoRiver', 'canyonGlide'],
    drop:      ['skylineBarrel', 'cometSoar', 'vertigoRiver', 'canyonGlide'],
    breakdown: ['riverSkim', 'rooftopDrift'],
    outro:     ['rooftopDrift', 'riverSkim'],
};
const GENTLE = { skylineBarrel: 'helicopterOrbit', canyonGlide: 'riverSkim', citadelHelix: 'helicopterOrbit' };

function pickRig(label, phrase, variant, o) {
    if (o.override && RIGS[o.override]) return o.override;
    const list = TABLE[label] || TABLE.verse;
    let name = list[(phrase + (label === 'verse' || label === 'chorus' ? variant : 0)) % list.length];
    if (o.fly < 0.72 && GENTLE[name]) name = GENTLE[name];
    return name;
}

const copyPose = (src) => ({ ...src });

export class Cinematographer {
    constructor() {
        this.reset();
    }

    reset() {
        this.key = '';
        this.cur = null;
        this._mid = null;
        this._out = null;
        this._fovKick = 0;
    }

    update(S, o) {
        const F = S.F;
        const dt = clamp(S.dt || 1 / 60, 0.001, 0.1);
        const sec = F.section || { label: 'verse', idx: 0 };
        const name = pickRig(sec.label, S.phrase, sec.idx, o);
        const key = `${name}:${sec.idx}:${S.phrase}:${o.override || ''}`;
        if (key !== this.key) {
            this.cur = { name, variant: sec.idx + S.phrase };
            this.key = key;
        }

        const target = RIGS[this.cur.name](F, { fly: o.fly, low: o.low, travel: o.travel, variant: this.cur.variant });

        if (!o.still) {
            const k = S.pulse.k * S.I;
            const hit = o.dropAge >= 0 ? Math.exp(-o.dropAge * 1.9) : 0;
            const wantFovBoost = 1.8 * k * o.fly + 7.5 * hit;
            this._fovKick = lerp(this._fovKick, wantFovBoost, 1 - Math.exp(-dt / 0.18));
            target.fov += this._fovKick;
        } else {
            target.roll = 0;
            target.fov = 58;
            this._fovKick = 0;
        }

        if (F.jumped || !this._out) {
            this._mid = copyPose(target);
            this._out = copyPose(target);
            return copyPose(this._out);
        }

        // Cascaded 2nd-order critically damped gimbal filter (liquid-smooth C1 motion, zero overshoot!)
        const aPos = 1 - Math.exp(-dt / 0.68);
        const aLook = 1 - Math.exp(-dt / 0.54);
        const aLens = 1 - Math.exp(-dt / 0.7);
        const m = this._mid, out = this._out;

        for (const k of ['x', 'y', 'z']) {
            m[k] = lerp(m[k], target[k], aPos);
            out[k] = lerp(out[k], m[k], aPos);
        }
        for (const k of ['lx', 'ly', 'lz']) {
            m[k] = lerp(m[k], target[k], aLook);
            out[k] = lerp(out[k], m[k], aLook);
        }
        for (const k of ['roll', 'fov']) {
            m[k] = lerp(m[k], target[k], aLens);
            out[k] = lerp(out[k], m[k], aLens);
        }
        return copyPose(out);
    }
}
