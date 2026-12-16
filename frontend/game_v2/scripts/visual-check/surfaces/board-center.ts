import { type Page } from "playwright";

import { RIVER_ROW_SIZE } from "../../../src/entities/tile/lib/river-shape.ts";
import { type BoardMeasure } from "../board-measure.ts";
import {
    type Box,
    EPSILON,
    type GroupedBox,
    type Size,
    contains,
    describeBox,
    describeSize,
    intersects,
} from "../boxes.ts";
import { type PageReport, type Viewport } from "../model.ts";
import { MIN_TEXT_PX } from "../text.ts";
import { MIN_RIVER_GAP, SHOWN_FACE_SLACK } from "./board-layout.ts";

/** One piece of the label: its text, whether it shows, its box and the part of it its clipping ancestors leave. */
interface LabelPiece {
    readonly text: string;
    readonly shown: boolean;
    readonly box: Box;
    readonly visible: Box | null;
}

/**
 * The centre's label for the badge whose differences show (a hovered badge's on a hovering screen): that badge's name and wind letter, the label's pieces, its font size and the name's width on one line.
 */
interface DiffLabelMeasure {
    readonly seat: string;
    readonly name: string;
    readonly windLetter: string;
    readonly fontPx: number;
    readonly nameWidth: number;
    readonly label: LabelPiece;
    readonly vs: LabelPiece;
    readonly slot: LabelPiece;
    readonly nameText: LabelPiece;
    readonly wind: LabelPiece;
    readonly otherLabelsShown: number;
    readonly center: Box;
    readonly centerPieces: readonly Box[];
}

type DiffLabelRead =
    | { readonly kind: "none"; readonly labelsShown: number }
    | { readonly kind: "unreadable"; readonly why: string }
    | ({ readonly kind: "label" } & DiffLabelMeasure);

function measureDiffLabel(page: Page): Promise<DiffLabelRead> {
    return page.evaluate(() => {
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function box(rect: DOMRect | Box): Box {
            return {
                height: rect.height,
                left: rect.left + window.scrollX,
                top: rect.top + window.scrollY,
                width: rect.width,
            };
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function shown(element: Element): boolean {
            const rect = element.getBoundingClientRect();
            return (
                rect.width >= 1 &&
                rect.height >= 1 &&
                element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
            );
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function piece(element: Element | null): LabelPiece {
            if (element === null) {
                return {
                    box: { height: 0, left: 0, top: 0, width: 0 },
                    shown: false,
                    text: "",
                    visible: null,
                };
            }
            const rect = element.getBoundingClientRect();
            let { bottom, left, right, top } = rect;
            for (let above = element.parentElement; above !== null; above = above.parentElement) {
                const style = getComputedStyle(above);
                if (style.overflowX !== "visible" || style.overflowY !== "visible") {
                    const outer = above.getBoundingClientRect();
                    left = Math.max(left, outer.left);
                    top = Math.max(top, outer.top);
                    right = Math.min(right, outer.right);
                    bottom = Math.min(bottom, outer.bottom);
                }
            }
            return {
                box: box(rect),
                shown: shown(element),
                text: element.textContent.replaceAll(/\s+/gu, " ").trim(),
                visible:
                    right - left >= 1 && bottom - top >= 1
                        ? box({ height: bottom - top, left, top, width: right - left })
                        : null,
            };
        }
        const labels = [...document.querySelectorAll(".board-center__diff-label")];
        const plate = matchMedia("(hover: hover)").matches
            ? document.querySelector(".nameplate:hover")
            : null;
        if (plate === null) {
            return { kind: "none" as const, labelsShown: labels.filter(shown).length };
        }
        const seat = /nameplate--(?<seat>bottom|right|top|left)\b/u.exec(plate.className)?.groups
            ?.seat;
        const label = document.querySelector(`.board-center__diff-label--${seat ?? "none"}`);
        const name = label?.querySelector(".board-center__diff-name") ?? null;
        const center = document.querySelector(".board-center");
        const context = document.createElement("canvas").getContext("2d");
        if (
            seat === undefined ||
            label === null ||
            name === null ||
            center === null ||
            context === null
        ) {
            return {
                kind: "unreadable" as const,
                why: "no label, name or centre for the shown badge",
            };
        }
        const nameStyle = getComputedStyle(name);
        context.font = `${nameStyle.fontStyle} ${nameStyle.fontWeight} ${nameStyle.fontSize} ${nameStyle.fontFamily}`;
        return {
            center: box(center.getBoundingClientRect()),
            centerPieces: [
                ...center.querySelectorAll(
                    ".board-center__round, .board-center__counts, .board-center__score-line",
                ),
            ]
                .filter(shown)
                .map((element) => box(element.getBoundingClientRect())),
            fontPx: Number.parseFloat(getComputedStyle(label).fontSize),
            kind: "label" as const,
            label: piece(label),
            name: plate.getAttribute("title") ?? "",
            nameText: piece(name),
            nameWidth: context.measureText(name.textContent).width,
            otherLabelsShown: labels.filter((other) => other !== label && shown(other)).length,
            seat,
            slot: piece(label.querySelector(".board-center__diff-slot")),
            vs: piece(label.querySelector(".board-center__diff-vs")),
            wind: piece(label.querySelector(".board-center__diff-wind")),
            windLetter:
                center
                    .querySelector(`.board-center__seat--${seat} .board-center__wind`)
                    ?.textContent.trim() ?? "",
        };
    });
}

/**
 * How far, in CSS pixels, the name's width measured on a canvas may part from its line's width before the label's
 * choice between the name and the wind is held to it: within it, the layout's own choice stands.
 */
const NAME_FIT_TOLERANCE = 1;

/** Each seat wind's name by the letter its side of the centre shows. */
const WIND_NAMES: ReadonlyMap<string, string> = new Map([
    ["E", "East"],
    ["S", "South"],
    ["W", "West"],
    ["N", "North"],
]);

/** Whether `inner` lies inside `outer`, within a pixel. */
function within(outer: Box, inner: Box): boolean {
    const grownOuter = {
        height: outer.height + 2,
        left: outer.left - 1,
        top: outer.top - 1,
        width: outer.width + 2,
    };
    return contains(grownOuter, inner);
}

/** Whether a piece shows whole: displayed, and no clipping ancestor cuts any of it. */
function wholeShown(piece: LabelPiece): boolean {
    return piece.shown && piece.visible !== null && within(piece.visible, piece.box);
}

/**
 * While a badge's differences show, the centre shows that badge's label alone, at a readable size: "vs" and, on the
 * line under it, the seat's whole name where it fits that line, else the seat's own wind, each wholly shown, inside
 * the centre and clear of the wall's count and every score. With no badge's differences showing, no label shows.
 */
export async function checkDiffLabel(page: Page, report: PageReport): Promise<void> {
    const read = await measureDiffLabel(page);
    if (read.kind === "none") {
        report.expect(
            read.labelsShown === 0,
            `${read.labelsShown} differences label(s) show with no badge hovered`,
        );
        return;
    }
    if (read.kind === "unreadable") {
        report.expect(false, `the hovered badge's label could not be read: ${read.why}`);
        return;
    }
    const where = `the ${read.seat} badge's label`;
    report.expect(read.otherLabelsShown === 0, `another seat's label shows beside ${where}`);
    report.expect(
        wholeShown(read.label),
        `${where} is not shown whole: ${describeBox(read.label.box)}`,
    );
    report.expect(
        read.fontPx >= MIN_TEXT_PX,
        `${where} is ${read.fontPx}px, under ${MIN_TEXT_PX}px`,
    );
    report.expect(
        read.vs.text === "vs" && wholeShown(read.vs),
        `${where} does not show "vs" whole`,
    );
    const spare = read.slot.box.width - read.nameWidth;
    const fits = Math.abs(spare) <= NAME_FIT_TOLERANCE ? read.wind.visible === null : spare > 0;
    const expected = fits ? read.nameText : read.wind;
    const expectedText = fits
        ? read.name
        : (WIND_NAMES.get(read.windLetter) ?? `wind "${read.windLetter}"`);
    report.expect(
        expected.text === expectedText &&
            wholeShown(expected) &&
            within(read.slot.box, expected.box),
        `${where} does not show "${expectedText}" whole on its line (name ${read.nameWidth.toFixed(1)}px, line ${read.slot.box.width.toFixed(1)}px): it shows "${expected.text}" at ${describeBox(expected.box)}`,
    );
    const other = fits ? read.wind : read.nameText;
    report.expect(
        other.visible === null,
        `${where} shows "${other.text}" beside "${expectedText}"`,
    );
    report.expect(
        contains(read.center, read.label.box),
        `${where} ${describeBox(read.label.box)} leaves the centre ${describeBox(read.center)}`,
    );
    const crowded = read.centerPieces.filter((piece) => intersects(piece, read.label.box));
    report.expect(
        crowded.length === 0,
        `${where} ${describeBox(read.label.box)} meets the centre's ${crowded.map(describeBox).join(", ")}`,
    );
}

/**
 * A landscape phone's centre at its least, whatever its river tile asks (`board-constants.ts`'s, not importable here),
 * less the 1px it may give the top river's edge (`board-geometry-phone.ts`'s `CENTRE_EDGE_GIVE`).
 */
const PHONE_CENTRE_LEAST: Size = { height: 68 - 1, width: 100 };
/** A desktop's centre's height in river tiles (`board-constants.ts`'s `DESKTOP_CENTRE_TILES`, not importable here). */
const DESKTOP_CENTRE_TILES = 4.5;

function isLandscapePhone(viewport: Viewport): boolean {
    return !viewport.desktop && !viewport.portrait;
}

function checkCompassDora(
    wall: NonNullable<BoardMeasure["compassDora"]>,
    { center, centerTexts }: Readonly<{ center: Box; centerTexts: readonly GroupedBox[] }>,
    report: PageReport,
): void {
    const { indicators } = wall;
    report.expect(
        indicators.length === 5,
        `middle wall has ${indicators.length} indicators, expected five`,
    );
    const [first] = indicators;
    if (first === undefined) {
        return;
    }
    const tileWidth = first.width;
    const start = center.left + (center.width - 5 * tileWidth) / 2;
    for (const [index, tile] of indicators.entries()) {
        report.expect(
            Math.abs(tile.width - tileWidth) <= SHOWN_FACE_SLACK &&
                Math.abs(tile.left - (start + index * tileWidth)) <= EPSILON &&
                Math.abs(tile.top - first.top) <= SHOWN_FACE_SLACK,
            `middle dora ${index + 1} at ${describeBox(tile)} should stand ${tileWidth.toFixed(1)}px wide in a row centred across ${describeBox(center)}`,
        );
    }
    const row: Box = {
        height: Math.max(...indicators.map((tile) => tile.height)),
        left: first.left,
        top: first.top,
        width: indicators.length * tileWidth,
    };
    report.expect(
        contains(center, row),
        `middle dora ${describeBox(row)} should stand inside the compass ${describeBox(center)}`,
    );
    const crossed = centerTexts.filter(({ box }) => box.width > 0 && intersects(box, row));
    report.expect(
        crossed.length === 0,
        `middle dora ${describeBox(row)} cover the compass's ${crossed.map(({ group }) => group).join(", ")}`,
    );
    const round = centerTexts.find(({ group }) => group.startsWith("board-center__round"));
    report.expect(
        round === undefined || row.top + row.height <= round.box.top + EPSILON,
        `middle dora ${describeBox(row)} should stand above the round ${round === undefined ? "" : describeBox(round.box)}`,
    );
    const top = wall.rivers.filter(({ group }) => group === "top");
    const bottom = wall.rivers.filter(({ group }) => group === "bottom");
    if (top.length === 0 || bottom.length === 0) {
        return;
    }
    const above = center.top - Math.max(...top.map(({ box }) => box.top + box.height));
    const below = Math.min(...bottom.map(({ box }) => box.top)) - center.top - center.height;
    report.expect(
        above >= MIN_RIVER_GAP && below >= MIN_RIVER_GAP && Math.abs(above - below) <= EPSILON,
        `the compass needs equal river clearance, measured ${above.toFixed(1)}px above and ${below.toFixed(1)}px below`,
    );
}

export function checkCenterScale(
    board: BoardMeasure,
    viewport: Viewport,
    report: PageReport,
): void {
    const { tileScale } = board;
    const { center } = board;
    report.expect(center !== null, "the centre is measurable");
    if (center === null || tileScale.river === null) {
        return;
    }
    const riverRow = RIVER_ROW_SIZE * tileScale.river;
    if (board.compassDora !== null) {
        checkCompassDora(board.compassDora, { center, centerTexts: board.centerTexts }, report);
        const expectedWidth = isLandscapePhone(viewport)
            ? Math.max(riverRow, PHONE_CENTRE_LEAST.width)
            : riverRow;
        report.expect(
            Math.abs(center.width - expectedWidth) <= EPSILON && center.height + EPSILON >= 48,
            `middle compass ${describeSize(center)} must span the river row and be at least 48px tall`,
        );
        return;
    }
    if (isLandscapePhone(viewport)) {
        const leastWidth = Math.max(riverRow, PHONE_CENTRE_LEAST.width);
        report.expect(
            center.width + EPSILON >= leastWidth,
            `centre ${describeSize(center)} is narrower than ${leastWidth}px`,
        );
        report.expect(
            center.height + EPSILON >= PHONE_CENTRE_LEAST.height,
            `centre ${describeSize(center)} is shorter than ${PHONE_CENTRE_LEAST.height}px`,
        );
        return;
    }
    const desktopHeight = DESKTOP_CENTRE_TILES * tileScale.river;
    report.expect(
        Math.abs(center.width - riverRow) <= EPSILON &&
            Math.abs(center.height - desktopHeight) <= EPSILON,
        `centre ${describeSize(center)} is not a six-tile row wide by four and a half river tiles tall (${riverRow}x${desktopHeight}px)`,
    );
}

/** How tall a single line of the counts stands at most, in its own font size. */
const ONE_LINE_EMS = 1.6;

/** A centre narrower than this (px, the next six river tiles past 108) may wrap its counts: they need about 48px. */
const ONE_LINE_LEAST_CENTRE_WIDTH = 114;

/**
 * A landscape phone's centre holds its round and counts inside its box, and the counts stay on one line unless the
 * centre is among the narrowest, which may wrap them.
 */
export function checkCenterContent(
    board: BoardMeasure,
    viewport: Viewport,
    report: PageReport,
): void {
    const { center, centerTexts, fonts } = board;
    if (center === null || !isLandscapePhone(viewport)) {
        return;
    }
    const shown = centerTexts.filter(({ box }) => box.width > 0);
    const round = shown.find(({ group }) => group.startsWith("board-center__round"));
    const counts = shown.find(({ group }) => group.startsWith("board-center__counts"));
    for (const piece of [round, counts]) {
        report.expect(
            piece === undefined || contains(center, piece.box),
            `${piece?.group ?? "a centre text"} ${piece === undefined ? "" : describeBox(piece.box)} is outside the centre ${describeBox(center)}`,
        );
    }
    const countsPx = fonts.find(({ name }) => name === "board-center__counts")?.px;
    if (
        center.width < ONE_LINE_LEAST_CENTRE_WIDTH ||
        counts === undefined ||
        countsPx === undefined
    ) {
        return;
    }
    report.expect(
        counts.box.height < ONE_LINE_EMS * countsPx,
        `the centre's counts wrap: ${counts.box.height.toFixed(1)}px tall at ${countsPx}px text`,
    );
}
