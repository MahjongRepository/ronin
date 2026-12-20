import { type Page } from "playwright";

import { type Box } from "./boxes.ts";
import {
    CONTRAST_MARKS,
    COVER_ATTRIBUTE,
    type ContrastTarget,
    type ContrastTargets,
    type FurnitureCover,
    type GlyphInk,
    type PaintedColour,
    type Rgb,
} from "./contrast-model.ts";

/**
 * The finest red stroke in the tile artwork, in the face's 300 units across: a pinzu's ring, drawn on a white band
 * about four times as wide (the 1p's ring), so thickening it to show its colour on a smaller face would all but cover
 * the band: a redraw of the artwork, not a change to the sprite's build.
 */
const FINEST_STROKE_UNITS = 5;
const FACE_UNITS = 300;
/**
 * The narrowest face, in device pixels, whose strokes the contrast check fails as drawn: the one whose finest stroke
 * (`FINEST_STROKE_UNITS`) is a device pixel wide. On a narrower face that stroke covers only part of a pixel, so its
 * best pixel is a blend with the face whose ratio turns on the pixel grid and the shot's resampling, whatever the
 * palette (a phone's meld tile can read 4.49:1, the 800x600 window's smallest faces 3.4-4.4:1); it is reported in the
 * page's summary instead (the spec: reported, not redrawn). Its inks' own colours are checked on every face.
 */
const MIN_GLYPH_DEVICE_PX = FACE_UNITS / FINEST_STROKE_UNITS;

/**
 * The paints the tile artwork authors as highlights or cut-outs, by their six-digit hex: white sheen and the face's
 * cream drawn over a pin's disc or a stick's body to show the face through it. Never inks a glyph is read by.
 */
const SPRITE_HIGHLIGHTS: readonly string[] = ["#ffffff", "#ecebe4"];

/** What the elements over a paint do to it: the opacity they apply and how their filters recolour it. */
interface Paint {
    readonly opacity: number;
    readonly recolour: (rgb: Rgb) => Rgb;
}

/**
 * Collect what the contrast check measures: the board's texts, its face-up tiles and its marks, inside the panel alone
 * while one covers the board (whatever lies under its dimming is not read), each by the part of it the viewport and
 * every clipping box above it show. Each mark element is tagged with its rule's batch (`data-contrast-<rule>`) for the
 * CSS that hides it.
 */
export function collectContrastTargets(page: Page): Promise<ContrastTargets> {
    return page.evaluate(
        ({ coverAttribute, highlights, least, marks }) => {
            const HIGHLIGHTS = new Set(highlights);
            const OPACITY_TOLERANCE = 0.001;
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function hexOf(
                authoredPaint: string | null,
                colour: PaintedColour | null,
            ): string | null {
                const paint = /#[0-9a-f]+/iu.exec(authoredPaint ?? "")?.[0] ?? authoredPaint;
                const short = /^#(?<red>[0-9a-f])(?<green>[0-9a-f])(?<blue>[0-9a-f])$/i.exec(
                    paint ?? "",
                )?.groups;
                const authoredHex =
                    short === undefined
                        ? (paint ?? "").toLowerCase()
                        : `#${short.red}${short.red}${short.green}${short.green}${short.blue}${short.blue}`.toLowerCase();
                const paintedHex =
                    colour === null
                        ? null
                        : `#${colour.rgb.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
                return authoredHex === paintedHex ? authoredHex : null;
            }
            const unreadable: string[] = [];
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function clipOf(rect: DOMRect | Box, element: Element): Box | null {
                let left = Math.max(0, rect.left);
                let top = Math.max(0, rect.top);
                let right = Math.min(window.innerWidth, rect.left + rect.width);
                let bottom = Math.min(window.innerHeight, rect.top + rect.height);
                for (
                    let above = element.parentElement;
                    above !== null;
                    above = above.parentElement
                ) {
                    const style = getComputedStyle(above);
                    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
                        const outer = above.getBoundingClientRect();
                        left = Math.max(left, outer.left);
                        top = Math.max(top, outer.top);
                        right = Math.min(right, outer.right);
                        bottom = Math.min(bottom, outer.bottom);
                    }
                }
                return right - left >= 2 && bottom - top >= 2
                    ? { height: bottom - top, left, top, width: right - left }
                    : null;
            }
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function shown(element: Element): boolean {
                const rect = element.getBoundingClientRect();
                return (
                    rect.width >= 2 &&
                    rect.height >= 2 &&
                    element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
                );
            }
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function meets(first: Box, second: Box): boolean {
                return (
                    first.left < second.left + second.width &&
                    second.left < first.left + first.width &&
                    first.top < second.top + second.height &&
                    second.top < first.top + first.height
                );
            }
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function named(element: Element): string {
                return element.className.toString().split(" ")[0] || element.tagName.toLowerCase();
            }
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function parsed(colour: string): PaintedColour | null {
                const mixed =
                    /color\(srgb (?<red>[\d.e-]+) (?<green>[\d.e-]+) (?<blue>[\d.e-]+)(?: \/ (?<alpha>[\d.e-]+))?\)/u.exec(
                        colour,
                    )?.groups;
                if (mixed !== undefined) {
                    return {
                        alpha: Number(mixed.alpha ?? 1),
                        rgb: [
                            Number(mixed.red) * 255,
                            Number(mixed.green) * 255,
                            Number(mixed.blue) * 255,
                        ],
                    };
                }
                const parts =
                    /rgba?\((?<red>[\d.]+),? (?<green>[\d.]+),? (?<blue>[\d.]+)(?:,? \/? ?(?<alpha>[\d.]+))?\)/u.exec(
                        colour,
                    )?.groups;
                return parts === undefined
                    ? null
                    : {
                          alpha: parts.alpha === undefined ? 1 : Number(parts.alpha),
                          rgb: [Number(parts.red), Number(parts.green), Number(parts.blue)],
                      };
            }
            /**
             * What `filter` does to an element's own colours, as the Filter Effects matrices in sRGB, or null for a
             * function the check cannot follow: drop shadows are painted beneath them, `grayscale` and `brightness`
             * are followed, anything else is unreadable.
             */
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function recolouring(filter: string): ((rgb: Rgb) => Rgb) | null {
                const steps: ((rgb: Rgb) => Rgb)[] = [];
                for (const { groups } of filter.matchAll(
                    /(?<name>[a-z-]+)\((?<argument>(?:[^()]|\([^()]*\))*)\)/g,
                )) {
                    const { argument = "", name } = groups ?? {};
                    const amount = argument.endsWith("%")
                        ? Number.parseFloat(argument) / 100
                        : Number(argument);
                    if (name === "grayscale") {
                        const keep = 1 - Math.min(1, amount);
                        steps.push(([red, green, blue]) => {
                            const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
                            return [
                                luma + keep * (red - luma),
                                luma + keep * (green - luma),
                                luma + keep * (blue - luma),
                            ];
                        });
                    } else if (name === "brightness") {
                        steps.push(([red, green, blue]) => [
                            Math.min(255, red * amount),
                            Math.min(255, green * amount),
                            Math.min(255, blue * amount),
                        ]);
                    } else if (name !== "drop-shadow") {
                        return null;
                    }
                }
                return (rgb) => steps.reduce((colour, step) => step(colour), rgb);
            }
            /**
             * What every element from `element` up to `until` (exclusive) does to its paint: the opacity it applies
             * and how its filters recolour it, innermost first; null under a filter or blend the check cannot follow.
             */
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function paintOf(element: Element, until: Element | null): Paint | null {
                let opacity = 1;
                const filters: ((rgb: Rgb) => Rgb)[] = [];
                for (
                    let at: Element | null = element;
                    at !== null && at !== until;
                    at = at.parentElement
                ) {
                    const style = getComputedStyle(at);
                    const filter = recolouring(style.filter);
                    if (filter === null || style.mixBlendMode !== "normal") {
                        return null;
                    }
                    filters.push(filter);
                    opacity *= Number(style.opacity);
                }
                return {
                    opacity,
                    recolour: (rgb) => filters.reduce((colour, filter) => filter(colour), rgb),
                };
            }
            function textColour(
                element: Element,
                which: string | null,
                label: string,
            ): PaintedColour | null {
                const style = getComputedStyle(element, which);
                const colour = parsed(style.webkitTextFillColor || style.color);
                const paint = paintOf(element, null);
                if (colour === null || paint === null) {
                    unreadable.push(label);
                    return null;
                }
                return { alpha: colour.alpha * paint.opacity, rgb: paint.recolour(colour.rgb) };
            }
            const board = document.querySelector(".game-board");
            const scope = board?.querySelector(".board-overlay__panel") ?? board;
            if (scope === null || scope === undefined) {
                return { glyphs: [], marks: [], texts: [], unreadable };
            }
            let covers = 0;
            function furnitureCover(element: Element, box: Box): FurnitureCover | null {
                const plate = element.closest(".nameplate");
                if (plate === null) {
                    return null;
                }
                const middle = document.elementFromPoint(
                    box.left + box.width / 2,
                    box.top + box.height / 2,
                );
                if (middle === null || plate.contains(middle)) {
                    return null;
                }
                const over: Box[] = [];
                for (
                    let at: Element | null = middle;
                    at !== null && at !== board;
                    at = at.parentElement
                ) {
                    const rect = at.getBoundingClientRect();
                    over.push({
                        height: rect.height,
                        left: rect.left + window.scrollX,
                        top: rect.top + window.scrollY,
                        width: rect.width,
                    });
                }
                const tag = String(covers);
                covers += 1;
                element.setAttribute(coverAttribute, tag);
                return { furniture: plate.className.split(" ")[1] ?? "nameplate", over, tag };
            }
            const elements = [...scope.querySelectorAll("*")].filter(
                (element) => element.closest(".tile, svg") === null && shown(element),
            );
            const ownTexts: ContrastTarget[] = elements.flatMap((element) =>
                [...element.childNodes]
                    .filter(
                        (node) =>
                            node.nodeType === Node.TEXT_NODE &&
                            (node.textContent ?? "").trim() !== "",
                    )
                    .flatMap((node) => {
                        const range = document.createRange();
                        range.selectNode(node);
                        const box = clipOf(range.getBoundingClientRect(), element);
                        const label = `text ${named(element)} "${(node.textContent ?? "").trim().slice(0, 24)}"`;
                        const colour = box === null ? null : textColour(element, null, label);
                        return box === null || colour === null
                            ? []
                            : [
                                  {
                                      box,
                                      colour,
                                      cover: furnitureCover(element, box),
                                      hiddenIn: "ink" as const,
                                      kind: "text" as const,
                                      label,
                                  },
                              ];
                    }),
            );
            const pseudoTexts: ContrastTarget[] = elements.flatMap((element) =>
                (["::before", "::after"] as const).flatMap((which) => {
                    const { content } = getComputedStyle(element, which);
                    const box = clipOf(element.getBoundingClientRect(), element);
                    const label = `text ${named(element)}${which} ${content}`;
                    const colour =
                        /^".*\S.*"$/u.test(content) && box !== null
                            ? textColour(element, which, label)
                            : null;
                    return box === null || colour === null
                        ? []
                        : [
                              {
                                  box,
                                  colour,
                                  hiddenIn: "pseudo" as const,
                                  kind: "text" as const,
                                  label,
                              },
                          ];
                }),
            );
            const texts = [...ownTexts, ...pseudoTexts];
            /** The paint the artwork itself names for a node (its own attribute or the nearest in the symbol above it). */
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function authored(node: Element, attribute: string, symbol: Element): string | null {
                for (let at: Element | null = node; at !== null; at = at.parentElement) {
                    const value = at.getAttribute(attribute);
                    if (value !== null || at === symbol) {
                        return value;
                    }
                }
                return null;
            }
            /** The opacity the artwork authors for a node's paint: its paint opacity, inherited, times every opacity up to the symbol. */
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function authoredOpacity(node: Element, paintOpacity: string, symbol: Element): number {
                let opacity = Number(authored(node, paintOpacity, symbol) ?? 1);
                for (
                    let at: Element | null = node;
                    at !== null && at !== symbol;
                    at = at.parentElement
                ) {
                    opacity *= Number(at.getAttribute("opacity") ?? 1);
                }
                return opacity;
            }
            /**
             * A symbol's inks: each fill and stroke, with the symbol's own opacities and filters and the rendered
             * instance's (`instance`), inks no pixel could tell apart (navy and black greyed) as one, but the artwork's
             * own highlights: a paint the sprite authors white and that still paints white, and its finish: a paint the
             * artwork itself authors translucent (a gloss's shade, sheen and catches over the opaque inks) and that still
             * paints at that opacity, so a style fading an opaque ink keeps it expected.
             * A paint is never dropped for being pale, so a real ink turned pale stays expected and fails.
             */
            function inksOf(symbol: Element, instance: Paint, use: Element): GlyphInk[] {
                const shade = getComputedStyle(use).getPropertyValue("--tile-art-shade");
                const keepShaded = 1 - (Number.parseFloat(shade) || 0) / 100;
                const inks = new Map<string, GlyphInk>();
                const shapes = symbol.querySelectorAll(
                    ":is(path, circle, ellipse, rect, polygon, polyline, line, text):not(:is(mask, clipPath, pattern) *)",
                );
                for (const node of shapes) {
                    const style = getComputedStyle(node);
                    const own = paintOf(node, symbol);
                    for (const [paint, share, attribute] of [
                        [style.fill, style.fillOpacity, "fill"],
                        [style.stroke, style.strokeOpacity, "stroke"],
                    ] as const) {
                        const colour = parsed(paint);
                        const authoredPaint = authored(node, attribute, symbol);
                        const highlight = HIGHLIGHTS.has(hexOf(authoredPaint, colour) ?? "");
                        const keep =
                            authoredPaint?.includes("--tile-art-shade") === true ? keepShaded : 1;
                        const shaded = (colour?.rgb ?? []).map((channel) => channel * keep);
                        const finishOpacity = authoredOpacity(node, `${attribute}-opacity`, symbol);
                        const finish =
                            own !== null &&
                            finishOpacity < 1 &&
                            Math.abs(Number(share) * own.opacity - finishOpacity) <
                                OPACITY_TOLERANCE;
                        const ink =
                            colour === null || own === null || highlight || finish
                                ? null
                                : {
                                      alpha:
                                          colour.alpha *
                                          Number(share) *
                                          own.opacity *
                                          instance.opacity,
                                      rgb: instance.recolour(
                                          own.recolour([shaded[0], shaded[1], shaded[2]]),
                                      ),
                                  };
                        if (ink !== null) {
                            const bucket = ink.rgb.map((channel) => Math.round(channel / 8));
                            inks.set(`${bucket.join(",")}@${ink.alpha}`, {
                                ...ink,
                                name: `rgb(${ink.rgb.map(Math.round).join(", ")})${ink.alpha < 1 ? ` at ${ink.alpha}` : ""}`,
                            });
                        }
                    }
                }
                return [...inks.values()];
            }
            const glyphs: ContrastTarget[] = [...scope.querySelectorAll(".tile:not(.tile-back)")]
                .filter((tile) => tile.querySelector('use[href^="#tile-"]') !== null && shown(tile))
                .flatMap((tile) => {
                    const use = tile.querySelector('use[href^="#tile-"]');
                    const href = use?.getAttribute("href") ?? "";
                    const symbol = document.querySelector(href);
                    if (symbol !== null && symbol.childElementCount === 0) {
                        return [];
                    }
                    const instance = use === null ? null : paintOf(use, null);
                    const inks =
                        symbol === null || instance === null || use === null
                            ? []
                            : inksOf(symbol, instance, use);
                    const rect = tile.getBoundingClientRect();
                    const box = use === null ? null : clipOf(use.getBoundingClientRect(), use);
                    const label = `glyph ${href.replace("#tile-", "")} in ${named(tile.parentElement ?? tile)}`;
                    if (inks.length === 0) {
                        unreadable.push(`${label} (no ink, or under a filter)`);
                        return [];
                    }
                    return box === null
                        ? []
                        : [
                              {
                                  box,
                                  inks,
                                  kind: "glyph" as const,
                                  label,
                                  small:
                                      Math.min(rect.width, rect.height) * window.devicePixelRatio <
                                      least,
                              },
                          ];
                });
            const batches: ContrastTarget[][] = [];
            for (const [rule, mark] of marks.entries()) {
                for (const element of [...scope.querySelectorAll(mark.selector)].filter(shown)) {
                    const rect = element.getBoundingClientRect();
                    const box = clipOf(
                        {
                            height: rect.height + 2 * mark.reach,
                            left: rect.left - mark.reach,
                            top: rect.top - mark.reach,
                            width: rect.width + 2 * mark.reach,
                        },
                        element,
                    );
                    if (box !== null) {
                        const target = {
                            absent: mark.absent === true,
                            box,
                            kind: "mark" as const,
                            label: `mark ${mark.name}`,
                        };
                        let batch = batches.findIndex((placed) =>
                            placed.every((other) => !meets(other.box, target.box)),
                        );
                        if (batch === -1) {
                            batch = batches.push([]) - 1;
                        }
                        batches[batch].push(target);
                        element.setAttribute(`data-contrast-${rule}`, String(batch));
                    }
                }
            }
            return { glyphs, marks: batches, texts, unreadable };
        },
        {
            coverAttribute: COVER_ATTRIBUTE,
            highlights: SPRITE_HIGHLIGHTS,
            least: MIN_GLYPH_DEVICE_PX,
            marks: CONTRAST_MARKS,
        },
    );
}
