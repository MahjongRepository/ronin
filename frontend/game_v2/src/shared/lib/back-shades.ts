type Triple = readonly [number, number, number];
type Matrix = readonly [Triple, Triple, Triple];

export interface BackShades {
    readonly rim: string;
    readonly light: string;
    readonly shade: string;
    readonly end: string;
    readonly side: string;
    readonly sideLow: string;
}

type ShadeName = "rim" | "light" | "shade" | "end";

const MID_DELTAS: Readonly<Record<ShadeName, number>> = {
    end: -0.19,
    light: 0.045,
    rim: 0.075,
    shade: -0.065,
};
const BLACK_TARGETS: Readonly<Record<ShadeName, number>> = {
    end: 0.07,
    light: 0.145,
    rim: 0.18,
    shade: 0.1,
};
const WHITE_TARGETS: Readonly<Record<ShadeName, number>> = {
    end: 0.72,
    light: 0.935,
    rim: 0.965,
    shade: 0.865,
};
const CHROMA_SHARES: Readonly<Record<ShadeName, number>> = {
    end: 0.82,
    light: 0.92,
    rim: 0.84,
    shade: 0.96,
};
const LYING_SIDE_FLOORS = { end: 0.17, shade: 0.22 } as const;
const DARK_EDGE = 0.32;
const LIGHT_EDGE = 0.82;

const LINEAR_TO_LMS: Matrix = [
    [0.4122214708, 0.5363325363, 0.0514459929],
    [0.2119034982, 0.6806995451, 0.1073969566],
    [0.0883024619, 0.2817188376, 0.6299787005],
];
const LMS_TO_OKLAB: Matrix = [
    [0.2104542553, 0.793617785, -0.0040720468],
    [1.9779984951, -2.428592205, 0.4505937099],
    [0.0259040371, 0.7827717662, -0.808675766],
];
const OKLAB_TO_LMS: Matrix = [
    [1, 0.3963377774, 0.2158037573],
    [1, -0.1055613458, -0.0638541728],
    [1, -0.0894841775, -1.291485548],
];
const LMS_TO_LINEAR: Matrix = [
    [4.0767416621, -3.3077115913, 0.2309699292],
    [-1.2684380046, 2.6097574011, -0.3413193965],
    [-0.0041960863, -0.7034186147, 1.707614701],
];

const CHANNEL_MAX = 255;
const GAMUT_EPSILON = 1e-6;
const CLIP_ONLY_EXCESS = 0.002;
const REDUCE_ONLY_EXCESS = 0.05;
const GAMUT_STEPS = 20;

function dot(row: Triple, vector: Triple): number {
    return row[0] * vector[0] + row[1] * vector[1] + row[2] * vector[2];
}

function multiply([first, second, third]: Matrix, vector: Triple): Triple {
    return [dot(first, vector), dot(second, vector), dot(third, vector)];
}

function mapTriple([first, second, third]: Triple, transform: (value: number) => number): Triple {
    return [transform(first), transform(second), transform(third)];
}

function channelAt(hex: string, start: number): number {
    return Number.parseInt(hex.slice(start, start + 2), 16);
}

function toLinear(channel: number): number {
    const value = channel / CHANNEL_MAX;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function fromLinear(value: number): number {
    const encoded = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, encoded)) * CHANNEL_MAX);
}

function oklabOf(hex: string): Triple {
    const linear = mapTriple([channelAt(hex, 1), channelAt(hex, 3), channelAt(hex, 5)], toLinear);
    const coneRoots = mapTriple(multiply(LINEAR_TO_LMS, linear), Math.cbrt);
    return multiply(LMS_TO_OKLAB, coneRoots);
}

function linearOf(oklab: Triple): Triple {
    const cones = mapTriple(multiply(OKLAB_TO_LMS, oklab), (value) => value ** 3);
    return multiply(LMS_TO_LINEAR, cones);
}

function inGamut(linear: Triple): boolean {
    return linear.every((value) => value >= -GAMUT_EPSILON && value <= 1 + GAMUT_EPSILON);
}

function gamutExcess(linear: Triple): number {
    return Math.max(0, ...linear.map((value) => Math.max(-value, value - 1)));
}

function blend(from: Triple, to: Triple, share: number): Triple {
    return [
        interpolate(from[0], to[0], share),
        interpolate(from[1], to[1], share),
        interpolate(from[2], to[2], share),
    ];
}

function withChroma([lightness, greenRed, blueYellow]: Triple, share: number): Triple {
    return [lightness, greenRed * share, blueYellow * share];
}

function largestChromaInGamut(oklab: Triple): number {
    let low = 0;
    let high = 1;
    for (let step = 0; step < GAMUT_STEPS; step += 1) {
        const middle = (low + high) / 2;
        if (inGamut(linearOf(withChroma(oklab, middle)))) {
            low = middle;
        } else {
            high = middle;
        }
    }
    return low;
}

function linearInGamut(oklab: Triple): Triple {
    const full = linearOf(oklab);
    const excess = gamutExcess(full);
    if (excess <= CLIP_ONLY_EXCESS) {
        return full;
    }
    const reduced = linearOf(withChroma(oklab, largestChromaInGamut(oklab)));
    const share = Math.min(
        1,
        (excess - CLIP_ONLY_EXCESS) / (REDUCE_ONLY_EXCESS - CLIP_ONLY_EXCESS),
    );
    return blend(full, reduced, share);
}

function hexOf(linear: Triple): string {
    return `#${linear.map((value) => fromLinear(value).toString(16).padStart(2, "0")).join("")}`;
}

function interpolate(from: number, to: number, share: number): number {
    return from + (to - from) * share;
}

function targetLightness(lightness: number, shade: ShadeName): number {
    const delta = MID_DELTAS[shade];
    if (lightness < DARK_EDGE) {
        return interpolate(BLACK_TARGETS[shade], DARK_EDGE + delta, lightness / DARK_EDGE);
    }
    if (lightness > LIGHT_EDGE) {
        return interpolate(
            LIGHT_EDGE + delta,
            WHITE_TARGETS[shade],
            (lightness - LIGHT_EDGE) / (1 - LIGHT_EDGE),
        );
    }
    return lightness + delta;
}

function shadeHex(oklab: Triple, shade: ShadeName, lift = 0): string {
    const [lightness, greenRed, blueYellow] = withChroma(oklab, CHROMA_SHARES[shade]);
    const target = Math.max(targetLightness(lightness, shade), lift);
    return hexOf(linearInGamut([target, greenRed, blueYellow]));
}

function lyingSideLift(lightness: number, floor: number): number {
    return floor * Math.max(0, 1 - lightness / DARK_EDGE);
}

/**
 * A back's bevel shades: the base's OKLab lightness moved and chroma eased per shade, its hue kept. A lying tile's
 * plastic side, near black, is lifted toward a floor so it does not read as a gap in the shadow.
 */
export function backShadesOf(base: string): BackShades {
    const oklab = oklabOf(base);
    const [lightness] = oklab;
    return {
        end: shadeHex(oklab, "end"),
        light: shadeHex(oklab, "light"),
        rim: shadeHex(oklab, "rim"),
        shade: shadeHex(oklab, "shade"),
        side: shadeHex(oklab, "shade", lyingSideLift(lightness, LYING_SIDE_FLOORS.shade)),
        sideLow: shadeHex(oklab, "end", lyingSideLift(lightness, LYING_SIDE_FLOORS.end)),
    };
}
