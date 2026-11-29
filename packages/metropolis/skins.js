/**
 * Metropolis district skins — reshapes the 360° nocturnal island city for each genre.
 */
const BASE = {
    heightScale: 1.0,
    density: 0.92,
    neonGain: 1.0,
    warmMix: 0.4,
    billboards: 0.9,
    drones: 1.0,
    rain: 0.62,
    wetness: 0.88,
    traffic: 1.0,
    fog: 0.0028,
    clouds: 0.8,
    stars: 0.72,
    lightning: 0.9,
    beams: 1.0,
    fly: 1.0,
    low: 0.15,
    anamorphic: 0.14,
};

const SKINS = {
    edm: {
        heightScale: 1.2, density: 0.98, neonGain: 1.24, warmMix: 0.2, billboards: 1.15, drones: 1.25,
        rain: 0.75, wetness: 1.0, traffic: 1.35, fog: 0.0026, clouds: 0.75, stars: 0.55,
        lightning: 1.2, beams: 1.28, fly: 1.15, anamorphic: 0.16,
    },
    pop: {
        heightScale: 1.04, density: 0.92, neonGain: 1.02, warmMix: 0.42, billboards: 1.0, drones: 1.1,
        rain: 0.52, wetness: 0.88, traffic: 1.1, fog: 0.0026, clouds: 0.65, stars: 0.82,
        lightning: 0.8, beams: 1.0, fly: 1.0, anamorphic: 0.14,
    },
    rock: {
        heightScale: 1.22, density: 0.95, neonGain: 0.92, warmMix: 0.32, billboards: 0.65, drones: 0.75,
        rain: 1.0, wetness: 1.0, traffic: 0.85, fog: 0.0033, clouds: 1.0, stars: 0.25,
        lightning: 1.65, beams: 0.92, fly: 1.18, anamorphic: 0.15,
    },
    hiphop: {
        heightScale: 0.94, density: 0.9, neonGain: 1.06, warmMix: 0.48, billboards: 0.88, drones: 0.9,
        rain: 0.66, wetness: 0.96, traffic: 1.15, fog: 0.0029, clouds: 0.8, stars: 0.45,
        lightning: 0.9, beams: 0.88, fly: 0.9, low: 0.75, anamorphic: 0.15,
    },
    latin: {
        heightScale: 0.96, density: 0.86, neonGain: 1.05, warmMix: 0.58, billboards: 0.92, drones: 1.15,
        rain: 0.28, wetness: 0.78, traffic: 1.1, fog: 0.0024, clouds: 0.5, stars: 0.95,
        lightning: 0.6, beams: 1.05, fly: 1.05, anamorphic: 0.13,
    },
    chill: {
        heightScale: 0.78, density: 0.82, neonGain: 0.72, warmMix: 0.76, billboards: 0.48, drones: 0.75,
        rain: 0.78, wetness: 0.92, traffic: 0.55, fog: 0.0025, clouds: 0.72, stars: 0.9,
        lightning: 0.0, beams: 0.45, fly: 0.58, low: 0.35, anamorphic: 0.1,
    },
    orchestral: {
        heightScale: 1.28, density: 0.88, neonGain: 0.8, warmMix: 0.62, billboards: 0.35, drones: 1.1,
        rain: 0.25, wetness: 0.72, traffic: 0.48, fog: 0.003, clouds: 0.85, stars: 1.0,
        lightning: 0.35, beams: 0.78, fly: 0.68, low: 0.0, anamorphic: 0.12,
    },
};

export function skinFor(genre) {
    return { ...BASE, ...(SKINS[genre] || SKINS.pop) };
}
