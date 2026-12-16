import { type Page } from "playwright";

import { type Box } from "./boxes.ts";
import {
    type ContrastFinding,
    type ContrastResult,
    type ContrastTarget,
    type ContrastTargets,
    type GlyphInk,
    MIN_CONTRAST,
    type PaintedColour,
    type Rgb,
} from "./contrast-model.ts";

/**
 * The most probe pixels a covered plate text may still change and count as covered, in shot pixels: the antialiased
 * sliver a rounded cover's corner leaves over a glyph's edge (two at 800x600, under a play switch's corner).
 */
const ROUNDED_COVER_CORNER_SLIVER_PIXELS = 4;

/**
 * The shots the contrast check reads, as base64 PNG: the page as drawn, without its ink, without its pseudo-elements'
 * text, and without each mark batch.
 */
export interface ContrastShots {
    readonly drawn: string;
    readonly ink: string;
    readonly whiteText: string;
    readonly blackText: string;
    readonly pseudo: string;
    readonly marks: readonly string[];
    /** Per probe batch, the inkless shot with only that batch's covered plate texts painted `PROBE_INK`. */
    readonly probes: readonly string[];
}

/**
 * Measure the targets in the page, from its shots:
 * - a text: its painted colour (composited over what lies beneath) against the background the page paints under it,
 *   read under its glyphs only (where the black and white probe shots differ in brightness). Its box is cut into
 *   square cells a sixth of a line high (at least two device pixels), the worst cell kept, so no band or patch under them is outvoted; and its ink must show somewhere (it changes a pixel);
 * - a glyph: each ink of its symbol, composited over the face's painted colour (the middle of the face, its glyph
 *   hidden), at every size; and, as drawn, each ink must show (a pixel nearest the blend of that ink with the face), its
 *   best pixel at the floor on a face of at least `MIN_GLYPH_DEVICE_PX`, below which a shortfall is only reported;
 * - a mark: its best changed pixel against the same pixel without it (an `absent` one must change none).
 */
export function measureContrast(
    page: Page,
    { shots, targets }: { readonly shots: ContrastShots; readonly targets: ContrastTargets },
): Promise<ContrastResult> {
    return page.evaluate(
        async ({ floor, sets, shotSet, sliver }) => {
            const INK_GAP = 2;
            const MIN_PIXEL_CHANGE = 8;
            const JPEG_FIRST_BYTE = 255;
            const TEXT_CELLS_A_LINE = 6;
            const TEXT_CELL_FLOOR = 2;
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            async function pixels(base64: string): Promise<ImageData> {
                const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
                const type = bytes[0] === JPEG_FIRST_BYTE ? "image/jpeg" : "image/png";
                const bitmap = await createImageBitmap(new Blob([bytes], { type }), {
                    resizeHeight: Math.round(window.innerHeight * window.devicePixelRatio),
                    resizeQuality: "high",
                    resizeWidth: Math.round(window.innerWidth * window.devicePixelRatio),
                });
                const canvas = document.createElement("canvas");
                canvas.width = bitmap.width;
                canvas.height = bitmap.height;
                const context = canvas.getContext("2d", { willReadFrequently: true });
                if (context === null) {
                    throw new Error("no 2d canvas to read a screenshot");
                }
                context.drawImage(bitmap, 0, 0);
                return context.getImageData(0, 0, bitmap.width, bitmap.height);
            }
            const linear = Array.from({ length: 256 }, (_unused, value) =>
                value <= 10 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4,
            );
            function luminance([red, green, blue]: Rgb): number {
                return (
                    0.2126 * linear[Math.round(red)] +
                    0.7152 * linear[Math.round(green)] +
                    0.0722 * linear[Math.round(blue)]
                );
            }
            function ratioOf(first: Rgb, second: Rgb): number {
                const [high, low] = [luminance(first), luminance(second)].toSorted(
                    (one, other) => other - one,
                );
                return (high + 0.05) / (low + 0.05);
            }
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function over({ alpha, rgb }: PaintedColour, ground: Rgb): Rgb {
                function mix(channel: 0 | 1 | 2): number {
                    return Math.round(alpha * rgb[channel] + (1 - alpha) * ground[channel]);
                }
                return [mix(0), mix(1), mix(2)];
            }
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function css(rgb: Rgb): string {
                return `rgb(${rgb.join(", ")})`;
            }
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function pixelAt(image: ImageData, at: number): Rgb {
                return [image.data[at], image.data[at + 1], image.data[at + 2]];
            }
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function changed(pixel: Rgb, ground: Rgb): boolean {
                return (
                    Math.max(
                        Math.abs(pixel[0] - ground[0]),
                        Math.abs(pixel[1] - ground[1]),
                        Math.abs(pixel[2] - ground[2]),
                    ) >= MIN_PIXEL_CHANGE
                );
            }
            function lumaAt(image: ImageData, at: number): number {
                const [red, green, blue] = pixelAt(image, at);
                return 0.299 * red + 0.587 * green + 0.114 * blue;
            }
            /** The ink a pixel lies nearest the blend of with its ground, or null for none. */
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function inkOf(inks: readonly GlyphInk[], pixel: Rgb, ground: Rgb): GlyphInk | null {
                let nearest: GlyphInk | null = null;
                let closest = Number.POSITIVE_INFINITY;
                const toPixel = pixel.map((value, channel) => value - ground[channel]);
                for (const ink of inks) {
                    const toInk = ink.rgb.map((value, channel) => value - ground[channel]);
                    const span = toInk.reduce((sum, value) => sum + value * value, 0);
                    const along = toInk.reduce(
                        (sum, value, channel) => sum + value * toPixel[channel],
                        0,
                    );
                    const share = span === 0 ? 0 : along / span;
                    const miss = toPixel.reduce(
                        (sum, value, channel) => sum + (value - share * toInk[channel]) ** 2,
                        0,
                    );
                    if (share > 0 && miss < closest) {
                        closest = miss;
                        nearest = ink;
                    }
                }
                return nearest;
            }
            const drawn = await pixels(shotSet.drawn);
            const scale = drawn.width / window.innerWidth;
            const failures: ContrastFinding[] = [];
            const reported: ContrastFinding[] = [];
            const missing: string[] = [];
            const collected = { glyph: 0, mark: 0, text: 0 };
            const lowest = {
                glyph: Number.POSITIVE_INFINITY,
                mark: Number.POSITIVE_INFINITY,
                text: Number.POSITIVE_INFINITY,
            };
            function deviceBox(box: Box): {
                left: number;
                top: number;
                right: number;
                bottom: number;
            } {
                return {
                    bottom: Math.min(drawn.height, Math.ceil((box.top + box.height) * scale)),
                    left: Math.floor(box.left * scale),
                    right: Math.min(drawn.width, Math.ceil((box.left + box.width) * scale)),
                    top: Math.floor(box.top * scale),
                };
            }
            /** Every pixel of a device-pixel area, drawn and in `without`. */
            function* pixelsIn(
                area: { left: number; top: number; right: number; bottom: number },
                without: ImageData,
            ): Generator<{ at: number; pixel: Rgb; ground: Rgb }> {
                for (let row = area.top; row < area.bottom; row += 1) {
                    for (let column = area.left; column < area.right; column += 1) {
                        const at = (row * drawn.width + column) * 4;
                        yield { at, ground: pixelAt(without, at), pixel: pixelAt(drawn, at) };
                    }
                }
            }
            /**
             * The part of an area the ink changed, as the box around its largest cluster of changed pixels (none more
             * than `INK_GAP` apart, so a stray pixel two shots draw differently never widens it), or null where none
             * changed: a pseudo-element's text is measured there, since its own box is not the element's.
             */
            function inkedArea(
                area: { left: number; top: number; right: number; bottom: number },
                without: ImageData,
            ): { left: number; top: number; right: number; bottom: number } | null {
                const inked = new Set<number>();
                const width = area.right - area.left;
                for (let row = area.top; row < area.bottom; row += 1) {
                    for (let column = area.left; column < area.right; column += 1) {
                        const at = (row * drawn.width + column) * 4;
                        if (changed(pixelAt(drawn, at), pixelAt(without, at))) {
                            inked.add((row - area.top) * width + column - area.left);
                        }
                    }
                }
                let largest: number[] = [];
                const seen = new Set<number>();
                for (const start of inked) {
                    const cluster = seen.has(start) ? [] : [start];
                    seen.add(start);
                    for (const member of cluster) {
                        const [row, column] = [Math.floor(member / width), member % width];
                        for (let down = -INK_GAP; down <= INK_GAP; down += 1) {
                            for (let across = -INK_GAP; across <= INK_GAP; across += 1) {
                                const neighbour = (row + down) * width + column + across;
                                if (
                                    column + across >= 0 &&
                                    column + across < width &&
                                    inked.has(neighbour) &&
                                    !seen.has(neighbour)
                                ) {
                                    seen.add(neighbour);
                                    cluster.push(neighbour);
                                }
                            }
                        }
                    }
                    largest = cluster.length > largest.length ? cluster : largest;
                }
                if (largest.length === 0) {
                    return null;
                }
                const rows = largest.map((pixel) => area.top + Math.floor(pixel / width));
                const columns = largest.map((pixel) => area.left + (pixel % width));
                return {
                    bottom: Math.max(...rows) + 1,
                    left: Math.min(...columns),
                    right: Math.max(...columns) + 1,
                    top: Math.min(...rows),
                };
            }
            /**
             * A small cell's painted background: the pixel of median luminance, a colour the page really painted (never
             * one mixed from channels), steady against a stray edge pixel.
             */
            function paintedOf(values: readonly Rgb[]): Rgb {
                return values.toSorted((one, other) => luminance(one) - luminance(other))[
                    Math.floor(values.length / 2)
                ];
            }
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function middleOf(values: readonly Rgb[]): Rgb {
                function middle(channel: 0 | 1 | 2): number {
                    const sorted = values
                        .map((value) => value[channel])
                        .toSorted((one, other) => one - other);
                    return sorted[Math.floor(sorted.length / 2)];
                }
                return [middle(0), middle(1), middle(2)];
            }
            function record(
                target: ContrastTarget,
                finding: ContrastFinding,
                report = false,
            ): void {
                if (finding.ratio < floor) {
                    (report ? reported : failures).push(finding);
                }
                if (!report) {
                    lowest[target.kind] = Math.min(lowest[target.kind], finding.ratio);
                }
            }
            function measureText(
                target: ContrastTarget,
                {
                    background,
                    light,
                    dark,
                    without,
                }: { background: ImageData; light: ImageData; dark: ImageData; without: ImageData },
            ): void {
                const inked = inkedArea(deviceBox(target.box), without);
                const { colour } = target;
                if (inked === null || colour === undefined) {
                    missing.push(target.label);
                    return;
                }
                const area = target.hiddenIn === "pseudo" ? inked : deviceBox(target.box);
                const { bottom, left: start, right: end, top: first } = area;
                const cell = Math.max(
                    TEXT_CELL_FLOOR,
                    Math.round((bottom - first) / TEXT_CELLS_A_LINE),
                );
                let worst: ContrastFinding | null = null;
                for (let top = first; top < bottom; top += cell) {
                    for (let left = start; left < end; left += cell) {
                        const part = {
                            bottom: Math.min(bottom, top + cell),
                            left,
                            right: Math.min(end, left + cell),
                            top,
                        };
                        const beneath: Rgb[] = [];
                        for (const { at, ground } of pixelsIn(part, background)) {
                            if (lumaAt(light, at) - lumaAt(dark, at) >= MIN_PIXEL_CHANGE) {
                                beneath.push(ground);
                            }
                        }
                        const ground = beneath.length === 0 ? null : paintedOf(beneath);
                        const ink = ground === null ? null : over(colour, ground);
                        const ratio =
                            ground === null || ink === null
                                ? Number.POSITIVE_INFINITY
                                : ratioOf(ink, ground);
                        if (
                            ground !== null &&
                            ink !== null &&
                            (worst === null || ratio < worst.ratio)
                        ) {
                            worst = {
                                ground: css(ground),
                                ink: css(ink),
                                label: target.label,
                                ratio,
                            };
                        }
                    }
                }
                if (worst === null) {
                    missing.push(target.label);
                    return;
                }
                record(target, worst);
            }
            function measureGlyph(target: ContrastTarget, without: ImageData): void {
                const area = deviceBox(target.box);
                const inks = target.inks ?? [];
                const inset = {
                    across: (area.right - area.left) / 4,
                    down: (area.bottom - area.top) / 4,
                };
                const face = middleOf(
                    [
                        ...pixelsIn(
                            {
                                bottom: Math.round(area.bottom - inset.down),
                                left: Math.round(area.left + inset.across),
                                right: Math.round(area.right - inset.across),
                                top: Math.round(area.top + inset.down),
                            },
                            without,
                        ),
                    ].map((pair) => pair.ground),
                );
                const best = new Map<GlyphInk, { ratio: number; pixel: Rgb; ground: Rgb }>();
                for (const { ground, pixel } of pixelsIn(area, without)) {
                    const ink =
                        changed(pixel, ground) && luminance(pixel) < luminance(ground)
                            ? inkOf(inks, pixel, ground)
                            : null;
                    if (ink !== null) {
                        const ratio = ratioOf(pixel, ground);
                        if (ratio > (best.get(ink)?.ratio ?? 0)) {
                            best.set(ink, { ground, pixel, ratio });
                        }
                    }
                }
                for (const ink of inks) {
                    const painted = over(ink, face);
                    record(target, {
                        ground: css(face),
                        ink: css(painted),
                        label: `${target.label} (${ink.name})`,
                        ratio: ratioOf(painted, face),
                    });
                    const shown = best.get(ink);
                    if (shown === undefined) {
                        missing.push(`${target.label} (${ink.name} not drawn)`);
                    } else if (shown.ratio < floor) {
                        (target.small === true ? reported : failures).push({
                            ground: css(shown.ground),
                            ink: css(shown.pixel),
                            label: `${target.label} (${ink.name}, as drawn)`,
                            ratio: shown.ratio,
                        });
                    }
                }
            }
            function measureMark(target: ContrastTarget, without: ImageData): void {
                let best: { ratio: number; pixel: Rgb; ground: Rgb } | null = null;
                for (const { ground, pixel } of pixelsIn(deviceBox(target.box), without)) {
                    const ratio = changed(pixel, ground) ? ratioOf(pixel, ground) : 0;
                    if (ratio > (best?.ratio ?? 0)) {
                        best = { ground, pixel, ratio };
                    }
                }
                if (target.absent === true) {
                    if (best !== null) {
                        missing.push(`${target.label} painted`);
                    }
                    return;
                }
                if (best === null) {
                    missing.push(target.label);
                    return;
                }
                record(target, {
                    ground: css(best.ground),
                    ink: css(best.pixel),
                    label: target.label,
                    ratio: best.ratio,
                });
            }
            const ink = await pixels(shotSet.ink);
            const pseudo = await pixels(shotSet.pseudo);
            const whiteText = await pixels(shotSet.whiteText);
            const blackText = await pixels(shotSet.blackText);
            const probes = await Promise.all(shotSet.probes.map(pixels));
            /** How many pixels of an area a probe's loud ink changes against the inkless shot: where the text shows. */
            function exposed(
                area: { left: number; top: number; right: number; bottom: number },
                probe: ImageData,
            ): number {
                let count = 0;
                for (let row = area.top; row < area.bottom; row += 1) {
                    for (let column = area.left; column < area.right; column += 1) {
                        const at = (row * drawn.width + column) * 4;
                        count += changed(pixelAt(probe, at), pixelAt(ink, at)) ? 1 : 0;
                    }
                }
                return count;
            }
            const shownTexts = sets.texts.filter((target) => {
                const probe = target.probe === undefined ? undefined : probes[target.probe];
                return probe === undefined || exposed(deviceBox(target.box), probe) > sliver;
            });
            for (const target of shownTexts) {
                collected.text += 1;
                const pseudoText = target.hiddenIn === "pseudo";
                measureText(target, {
                    background: ink,
                    dark: pseudoText ? whiteText : blackText,
                    light: pseudoText ? blackText : whiteText,
                    without: pseudoText ? pseudo : ink,
                });
            }
            for (const target of sets.glyphs) {
                collected.glyph += 1;
                measureGlyph(target, ink);
            }
            for (const [batch, shot] of shotSet.marks.entries()) {
                const without = await pixels(shot);
                for (const target of sets.marks[batch]) {
                    collected.mark += 1;
                    measureMark(target, without);
                }
            }
            return { collected, failures, lowest, missing, reported };
        },
        {
            floor: MIN_CONTRAST,
            sets: targets,
            shotSet: shots,
            sliver: ROUNDED_COVER_CORNER_SLIVER_PIXELS,
        },
    );
}
