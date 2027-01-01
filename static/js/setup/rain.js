// Rain has nothing worth keeping above 10 kHz, so half the samples are enough.
const RATE = 22050;

/**
 * Light rain that loops without a seam: everything is written on a circle, so
 * the end runs into the beginning. Steady drizzle, and soft taps on the glass.
 */
export function rainLoop(seconds) {
    const length = Math.floor(seconds * RATE);
    const buffer = new AudioBuffer({ length, sampleRate: RATE, numberOfChannels: 1 });
    const data = buffer.getChannelData(0);

    // Two turns around the same noise: by the second the filters have
    // forgotten where they started, so sample 0 follows the last one.
    const white = new Float32Array(length);
    for (let i = 0; i < length; i++) white[i] = Math.random() * 2 - 1;
    let a = 0;
    let b = 0;
    let rumble = 0;
    for (let turn = 0; turn < 2; turn++) {
        for (let i = 0; i < length; i++) {
            a += (white[i] - a) * 0.34;
            b += (a - b) * 0.34;
            rumble += (b - rumble) * 0.045;
            // It comes and goes, a whole number of times per loop.
            const gust = 1 + 0.16 * Math.sin((2 * Math.PI * 2 * i) / length) + 0.08 * Math.sin((2 * Math.PI * 5 * i) / length + 1);
            data[i] = (b - rumble) * gust;
        }
    }
    for (let k = 0; k < seconds * 9; k++) {
        const at = Math.floor(Math.random() * length);
        const f = 420 + Math.random() * 900;
        const loud = 0.10 + 0.5 * Math.random() ** 4;
        for (let i = 0; i < RATE * 0.05; i++) {
            const t = i / RATE;
            data[(at + i) % length] += Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 130) * Math.min(1, t * 900) * loud;
        }
    }
    return buffer;
}
