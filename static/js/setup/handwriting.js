/**
 * Handwriting: a single-stroke alphabet, as a finger writes it on a fogged
 * window. Each glyph is the path the finger follows, so text can be drawn in
 * writing order.
 *
 * Glyphs sit on a grid where capitals go from y=0 to the baseline at y=100
 * and lowercase starts at y=50. Accented letters are the plain letter plus
 * its mark. No DOM here: tests/js/handwriting.test.mjs runs it in Node.
 */

/** glyph -> [advance width, path (M, L and C, absolute)] */
const GLYPHS = {
    a: [55, 'M42 60C34 47 8 48 8 76C8 103 34 104 42 80M43 52C42 70 41 90 52 98'],
    b: [52, 'M11 4C10 40 9 70 10 98M10 74C18 47 46 48 45 75C44 102 18 104 10 88'],
    c: [48, 'M42 60C32 45 8 50 8 77C8 103 32 104 43 90'],
    d: [56, 'M42 60C32 45 8 50 8 77C8 103 34 103 42 82M43 4C42 40 41 80 50 98'],
    e: [50, 'M9 76C24 78 44 74 41 60C37 44 9 48 8 76C8 103 32 104 44 90'],
    f: [38, 'M37 12C28 -2 18 8 18 28C18 55 18 80 17 99M4 52C14 50 24 50 34 49'],
    g: [54, 'M42 60C32 45 8 50 8 75C8 100 34 100 42 80M43 52C43 80 44 108 39 121C32 138 14 134 8 123'],
    h: [54, 'M11 4C10 40 9 70 10 99M10 74C18 50 42 45 42 68C42 80 41 90 46 98'],
    i: [25, 'M12 52C11 70 11 87 16 98M12 30L13 33'],
    j: [28, 'M19 52C19 80 20 106 16 119C12 133 2 131 -3 124M19 30L20 33'],
    k: [46, 'M11 4C10 40 9 70 10 99M39 52C30 64 20 71 11 76C22 80 32 90 43 98'],
    l: [25, 'M12 4C11 40 9 82 17 98'],
    m: [74, 'M10 52C10 70 10 85 10 99M10 72C16 49 36 45 36 68L36 99M36 72C42 49 62 45 62 68C62 80 61 92 66 98'],
    n: [55, 'M10 52C10 70 10 85 10 99M10 74C18 49 42 45 42 68C42 80 41 90 46 98'],
    o: [54, 'M27 50C1 50 1 101 27 101C53 101 53 50 27 50'],
    p: [52, 'M10 52C10 80 10 110 9 134M10 74C18 47 46 48 45 75C44 102 18 104 10 88'],
    q: [56, 'M42 60C32 45 8 50 8 75C8 101 34 101 42 80M43 52C43 80 42 110 44 133L53 124'],
    r: [39, 'M10 52C10 70 10 85 10 99M10 76C14 58 24 48 36 53'],
    s: [46, 'M38 58C30 45 10 48 11 62C12 76 40 74 39 88C38 105 14 104 7 92'],
    t: [40, 'M18 22C17 50 16 76 18 90C20 102 32 101 37 94M4 50C14 48 24 48 35 47'],
    u: [55, 'M10 52C9 70 8 101 25 101C38 101 42 84 42 54C42 72 41 90 50 98'],
    v: [48, 'M6 52C12 68 18 86 24 99C30 84 38 66 42 51'],
    w: [68, 'M6 52C10 68 14 86 20 99C26 86 30 74 34 62C38 76 42 88 48 99C54 84 60 66 62 51'],
    x: [50, 'M8 53C20 68 32 84 43 99M42 52C30 68 18 84 7 99'],
    y: [54, 'M8 52C9 72 14 91 26 91C38 91 42 72 42 53C42 86 42 108 37 121C31 138 14 135 8 123'],
    z: [50, 'M9 54C20 52 30 52 41 52C30 68 18 84 8 99C20 97 32 97 44 97'],

    A: [68, 'M6 99C16 70 26 36 34 5C42 36 52 70 62 99M16 68C28 65 42 64 53 65'],
    B: [62, 'M12 5C11 40 11 70 12 99M12 7C34 -1 50 9 48 26C46 42 28 48 13 49C36 46 56 55 54 74C52 97 30 103 12 98'],
    C: [62, 'M54 22C42 0 8 4 8 54C8 104 44 106 57 82'],
    D: [68, 'M12 5C11 40 11 70 12 99M11 7C40 3 62 22 61 52C60 84 36 103 12 98'],
    E: [56, 'M50 7C36 5 24 5 12 7C11 40 11 70 12 98C26 100 40 99 52 96M12 51C24 49 34 49 44 50'],
    F: [52, 'M50 7C36 5 24 5 12 7C11 40 11 70 12 99M12 51C24 49 34 49 43 50'],
    G: [66, 'M56 22C42 0 8 4 8 54C8 104 50 106 57 78L57 58C50 57 44 57 36 58'],
    H: [68, 'M12 5C11 40 11 70 12 99M56 5C55 40 55 70 57 99M12 52C28 49 42 49 56 50'],
    I: [28, 'M14 5C13 40 13 70 14 99'],
    J: [50, 'M40 5C40 40 42 74 36 88C28 105 10 101 6 84'],
    K: [60, 'M12 5C11 40 11 70 12 99M52 7C40 28 26 44 13 54C28 62 42 80 56 99'],
    L: [54, 'M12 5C11 40 11 70 12 97C26 99 38 98 50 96'],
    M: [80, 'M10 99C11 66 13 34 16 6C24 32 32 54 40 72C48 54 56 32 64 6C67 34 69 66 70 99'],
    N: [69, 'M12 99C12 66 12 34 12 6C26 38 42 70 57 98C57 66 57 34 57 4'],
    O: [73, 'M36 4C-1 4 -1 101 36 101C73 101 73 4 36 4'],
    P: [58, 'M12 5C11 40 11 70 12 99M12 7C36 -1 54 11 52 30C50 50 30 56 13 55'],
    Q: [75, 'M36 4C-1 4 -1 101 36 101C73 101 73 4 36 4M42 76C50 86 58 96 66 105'],
    R: [62, 'M12 5C11 40 11 70 12 99M12 7C36 -1 54 11 52 30C50 50 30 56 13 55C32 62 44 80 56 99'],
    S: [60, 'M48 20C38 0 10 5 11 28C12 52 52 48 52 74C52 105 18 108 7 84'],
    T: [66, 'M4 8C24 5 44 5 62 7M33 7C32 40 32 70 33 99'],
    U: [69, 'M11 5C10 40 4 101 34 101C62 101 58 40 58 5'],
    V: [65, 'M5 5C14 38 24 70 33 99C42 70 52 38 60 5'],
    W: [92, 'M5 5C12 38 18 70 26 99C34 72 40 46 46 24C52 46 58 72 66 99C74 70 80 38 86 5'],
    X: [63, 'M8 5C24 36 40 68 56 99M56 5C40 36 24 68 7 99'],
    Y: [63, 'M6 5C14 24 22 40 32 52C42 40 50 24 57 5M32 52C31 68 31 84 32 99'],
    Z: [65, 'M8 8C24 5 40 5 54 7C40 38 22 68 7 97C24 94 42 94 58 97'],

    0: [60, 'M30 4C0 4 0 101 30 101C60 101 60 4 30 4'],
    1: [44, 'M10 24C18 18 24 12 29 4C28 40 28 70 29 99'],
    2: [60, 'M9 26C14 -1 50 -1 49 28C48 54 22 76 8 98C24 94 40 95 54 97'],
    3: [60, 'M10 16C20 -1 50 1 47 26C45 42 32 48 22 49C40 46 56 58 53 76C50 105 16 107 7 84'],
    4: [62, 'M38 4C28 28 16 50 6 68C24 66 42 66 58 66M43 42C42 62 42 82 43 99'],
    5: [60, 'M50 6C38 5 26 5 16 7C14 22 13 34 12 46C30 34 56 46 53 72C50 105 18 107 7 86'],
    6: [60, 'M46 7C22 16 8 46 8 72C8 109 54 109 53 74C52 47 18 45 10 72'],
    7: [58, 'M8 8C24 5 40 5 54 7C42 36 30 66 24 99'],
    8: [60, 'M46 18C36 -1 10 3 12 26C14 50 54 48 53 76C52 107 8 107 8 76C8 50 44 48 46 18'],
    9: [58, 'M50 32C44 1 8 3 8 32C8 59 44 59 50 30C52 56 48 80 38 99'],

    '.': [22, 'M10 96L11 99'],
    ',': [22, 'M14 95C14 102 10 109 6 113'],
    '!': [26, 'M12 5C12 30 11 50 12 73M12 95L13 98'],
    '?': [52, 'M8 24C12 -1 46 1 44 28C42 48 26 52 26 73M26 95L27 98'],
    '¡': [26, 'M13 36L12 39M13 61C12 84 12 107 11 129'],
    '¿': [52, 'M26 36L25 39M26 61C26 82 10 86 8 106C6 133 40 135 44 110'],
    "'": [18, 'M10 4C10 10 9 16 8 22'],
    '-': [44, 'M8 66C18 64 26 64 36 65'],
    '_': [56, 'M4 107C20 106 36 106 52 107'],
    ' ': [34, ''],
    // ł and Ł do not decompose into a letter and a mark.
    ł: [27, 'M13 4C12 40 10 82 18 98M3 62C10 56 17 50 25 44'],
    Ł: [56, 'M14 5C13 40 13 70 14 97C28 99 40 98 52 96M3 62C14 54 24 47 35 41'],
    ı: [25, 'M12 52C11 70 11 87 16 98'],
    ȷ: [28, 'M19 52C19 80 20 106 16 119C12 133 2 131 -3 124'],

    // Drawings, by private-use characters (see DOODLES).
    '\ue000': [150, 'M28 92C2 92 0 58 26 54C24 18 74 8 84 40C108 26 138 46 124 68C146 72 140 94 120 92C90 94 58 93 28 92M42 112C40 118 38 124 35 130M74 112C72 118 70 124 67 130M106 112C104 118 102 124 99 130'],
    '\ue001': [110, 'M55 2C-14 2 -14 102 55 102C124 102 124 2 55 2M37 34L37 46M72 34L72 46M28 64C38 86 72 86 83 62'],
    '\ue002': [92, 'M30 82C24 72 4 76 6 90C8 104 34 102 32 84C31 58 31 34 32 12C50 10 66 6 82 0C82 24 81 48 82 72C76 62 56 66 58 80C60 94 84 92 82 72'],
    '\ue003': [104, 'M52 98C20 76 2 56 6 32C10 8 42 6 52 32C62 6 94 8 98 32C102 56 84 76 52 98'],
};

/** What the finger draws when there is nothing to say. */
export const DOODLES = { cloud: '\ue000', smile: '\ue001', note: '\ue002', heart: '\ue003' };

/** Combining mark -> path, centred on x=0, on the baseline of a capital's top (y=0). */
const MARKS = {
    '\u0300': 'M-10 -22C-4 -18 2 -13 7 -8',
    '\u0301': 'M9 -23C4 -18 -2 -13 -7 -8',
    '\u0302': 'M-12 -8C-8 -14 -4 -19 0 -23C4 -19 8 -14 12 -8',
    '\u0303': 'M-15 -11C-9 -22 -3 -20 1 -14C5 -8 11 -8 15 -18',
    '\u0307': 'M0 -14L1 -11',
    '\u0308': 'M-10 -14L-9 -11M9 -14L10 -11',
    '\u030a': 'M0 -25C-12 -25 -12 -7 0 -7C12 -7 12 -25 0 -25',
    '\u030c': 'M-12 -22C-8 -16 -4 -12 0 -8C4 -12 8 -16 12 -22',
    // Below the letter: drawn from the baseline instead.
    '\u0327': 'M1 102C0 108 12 110 6 119C2 125 -6 122 -9 118',
    '\u0328': 'M12 100C2 108 2 122 14 120',
};
const BELOW = new Set(['\u0327', '\u0328']);

const LINE_HEIGHT = 150;
/** Where lowercase marks sit: this much lower than on capitals. */
const LOWERCASE_DROP = 46;
const parsed = new Map();

/** Path -> strokes, each a list of [x, y] points close enough to draw as lines. */
export function flatten(path, step = 5) {
    const strokes = [];
    let points = null;
    const tokens = path.match(/[MLC]|-?\d+(?:\.\d+)?/g) || [];
    let i = 0;
    let op = '';
    const num = () => Number(tokens[i++]);
    while (i < tokens.length) {
        if (/[MLC]/.test(tokens[i])) op = tokens[i++];
        if (op === 'M') {
            points = [[num(), num()]];
            strokes.push(points);
        } else if (op === 'L') {
            points.push([num(), num()]);
        } else {
            const [x0, y0] = points[points.length - 1];
            const [x1, y1, x2, y2, x3, y3] = [num(), num(), num(), num(), num(), num()];
            const rough = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
            const n = Math.max(3, Math.ceil(rough / step));
            for (let k = 1; k <= n; k++) {
                const t = k / n;
                const u = 1 - t;
                points.push([
                    u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
                    u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
                ]);
            }
        }
    }
    return strokes;
}

function strokesOf(path) {
    if (!parsed.has(path)) parsed.set(path, flatten(path));
    return parsed.get(path);
}

/** A letter's own small lean and bounce, the same every time it is in the same place. */
function wobble(char, index) {
    const seed = Math.sin(char.codePointAt(0) * 12.9898 + index * 78.233) * 43758.5453;
    const a = seed - Math.floor(seed);
    const b = (a * 97.13) % 1;
    return { dy: (a - 0.5) * 5, lean: (b - 0.5) * 0.07 };
}

const isLower = (base) => base.toLowerCase() === base && base.toUpperCase() !== base;

/**
 * Lay text out on one line.
 * @param {string} text
 * @returns {{ strokes: number[][][], width: number, top: number, bottom: number, missing: string[] }}
 *   strokes in writing order, in glyph units; `missing` lists what this
 *   alphabet cannot write (the caller falls back to a font for the whole text).
 */
export function write(text) {
    const strokes = [];
    const missing = [];
    let x = 0;
    let index = 0;
    for (const cluster of clusters(text)) {
        let [base, ...marks] = cluster;
        const known = marks.filter((m) => MARKS[m]);
        // The mark takes the place of the dot.
        const above = known.some((m) => !BELOW.has(m));
        if (above && base === 'i') base = 'ı';
        if (above && base === 'j') base = 'ȷ';
        const glyph = Object.hasOwn(GLYPHS, base) ? GLYPHS[base] : null;
        if (!glyph || known.length !== marks.length) {
            missing.push(cluster.join(''));
            continue;
        }
        const [width, path] = glyph;
        const { dy, lean } = wobble(base, index++);
        const place = ([px, py]) => [x + px + (100 - py) * lean, py + dy];
        for (const stroke of strokesOf(path)) strokes.push(stroke.map(place));
        for (const mark of known) {
            const drop = !BELOW.has(mark) && isLower(base) ? LOWERCASE_DROP : 0;
            for (const stroke of strokesOf(MARKS[mark])) {
                strokes.push(stroke.map(([px, py]) => place([px + width / 2 - 1, py + drop])));
            }
        }
        x += width;
    }
    let top = Infinity;
    let bottom = -Infinity;
    for (const stroke of strokes) {
        for (const [, y] of stroke) {
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
        }
    }
    return { strokes, width: x, top: strokes.length ? top : 0, bottom: strokes.length ? bottom : 0, missing };
}

/** Letters with their combining marks: 'ñ' -> ['n', '\u0303']. */
function clusters(text) {
    const out = [];
    for (const char of String(text).normalize('NFD')) {
        if (/\p{M}/u.test(char) && out.length) out[out.length - 1].push(char);
        else out.push([char]);
    }
    return out;
}

/**
 * Text as strokes that fit a box, broken into lines at spaces when that
 * lets them be written bigger.
 * @param {string} text
 * @param {{ x: number, y: number, width: number, height: number }} box
 * @param {{ maxSize?: number, lines?: number }} [options] maxSize: the tallest a capital may be
 * @returns {{ strokes: number[][][], size: number, missing: string[] }}
 */
export function fit(text, box, { maxSize = 200, lines = 2 } = {}) {
    const words = String(text).trim().split(/\s+/).filter(Boolean);
    if (!words.length) return { strokes: [], size: 0, missing: [] };
    let best = null;
    for (let count = 1; count <= Math.min(lines, words.length); count++) {
        const rows = splitEvenly(words, count).map((row) => write(row.join(' ')));
        const width = Math.max(1, ...rows.map((r) => r.width));
        const top = Math.min(0, rows[0].top);
        const bottom = Math.max(100, rows[rows.length - 1].bottom);
        const height = bottom - top + LINE_HEIGHT * (rows.length - 1);
        const scale = Math.min(box.width / width, box.height / height, maxSize / 100);
        if (!best || scale > best.scale * 1.05) best = { rows, scale, top, height };
    }
    const { rows, scale, top, height } = best;
    const strokes = [];
    rows.forEach((row, i) => {
        const left = box.x + (box.width - row.width * scale) / 2;
        const y0 = box.y + (box.height - height * scale) / 2 + (i * LINE_HEIGHT - top) * scale;
        for (const stroke of row.strokes) strokes.push(stroke.map(([x, y]) => [left + x * scale, y0 + y * scale]));
    });
    return { strokes, size: scale * 100, missing: rows.flatMap((r) => r.missing) };
}

/** Words into `count` rows of about the same length. */
function splitEvenly(words, count) {
    if (count === 1) return [words];
    const target = words.join(' ').length / count;
    const rows = [[]];
    for (const word of words) {
        const row = rows[rows.length - 1];
        if (row.length && rows.length < count && [...row, word].join(' ').length > target + word.length / 2) rows.push([word]);
        else row.push(word);
    }
    return rows;
}
