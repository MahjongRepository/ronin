import { type Page } from "playwright";

import { type BoardMeasure } from "../board-measure.ts";
import {
    type Box,
    EPSILON,
    type GroupedBox,
    MIN_ACTION_SIZE,
    contains,
    describeBox,
    near,
} from "../boxes.ts";
import { PageRecord, type PageReport, type TaskResult } from "../model.ts";

/** A badge's pill keeps at least this far off any tile on the table (px). */
const PLATE_TILE_GAP = 4;
const PLATE_WAITS_GAP = 6;

/** Each badge's fixed coordinates by seat, where a page measured a board in landscape (`checkBadgePlaces`). */
export const BADGE_ANCHORS = new PageRecord<Readonly<Record<string, number>>>();

/** The settings cog and the leave button sit on the board and the screen, large enough to tap. */
export function checkMenuButtons(board: BoardMeasure, screen: Box, report: PageReport): void {
    for (const button of board.menu) {
        report.expect(
            contains(board.board, button) && contains(screen, button),
            `the page's button ${describeBox(button)} is off the board or screen`,
        );
        report.expect(
            button.width >= MIN_ACTION_SIZE - EPSILON && button.height >= MIN_ACTION_SIZE - EPSILON,
            `the page's button is under ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE}: ${describeBox(button)}`,
        );
    }
}

/** Every badge is a control: its tap area, the plate's button, meets the control floor whatever its pill's size. */
export function checkBadgeTaps(board: BoardMeasure, expected: number, report: PageReport): void {
    const small = board.nameplates.filter(
        (plate) =>
            plate.width < MIN_ACTION_SIZE - EPSILON || plate.height < MIN_ACTION_SIZE - EPSILON,
    );
    report.expect(
        board.nameplates.length === expected && small.length === 0,
        `badge tap areas under ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE} (${board.nameplates.length} of ${expected} shown): ${small.map(describeBox).join(", ")}`,
    );
}

/**
 * The seats the board cues as in turn, as painted, never by their state's class: the centre's edge lit on their side
 * (shown, its edge's line opaque and of some width), and any badge whose pill is underlined (an opaque cue, the pill
 * shown), which the look spec no longer draws.
 */
interface TurnCues {
    readonly bars: readonly string[];
    readonly badges: readonly string[];
    /** A panel says no round plays: a replay's seating, a round's result or the game's end, never the opening screen. */
    readonly roundOver: boolean;
}

export function measureTurnCues(page: Page): Promise<TurnCues> {
    return page.evaluate(() => {
        const board = document.querySelector(".game-board");
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function seatOf(element: Element, block: string): string {
            return (
                new RegExp(`${block}--(?<seat>bottom|right|top|left)\\b`, "u").exec(
                    element.className,
                )?.groups?.seat ?? "?"
            );
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function opaque(colour: string): boolean {
            const channels = (/\((?<inner>[^)]*)\)/u.exec(colour)?.groups?.inner ?? "")
                .split(/[\s,/]+/u)
                .filter((channel) => channel !== "");
            const alpha = channels.length >= 4 ? Number.parseFloat(channels[3]) : 1;
            return colour !== "" && colour !== "transparent" && alpha > 0;
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function shown(element: Element): boolean {
            return element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        }
        const bars = [...(board?.querySelectorAll(".board-center__seat") ?? [])].filter((seat) => {
            const bar = getComputedStyle(seat, "::after");
            return (
                shown(seat) &&
                bar.content !== "none" &&
                bar.display !== "none" &&
                bar.visibility === "visible" &&
                Number.parseFloat(bar.opacity) > 0 &&
                Number.parseFloat(bar.width) > 0 &&
                Number.parseFloat(bar.height) > 0 &&
                opaque(bar.backgroundColor)
            );
        });
        const underlined = [...(board?.querySelectorAll(".nameplate") ?? [])].filter((plate) => {
            const pill = plate.querySelector(".nameplate__pill");
            if (pill === null || !shown(pill)) {
                return false;
            }
            const cue = getComputedStyle(pill, "::after");
            return (
                cue.visibility === "visible" &&
                Number.parseFloat(cue.width) > 0 &&
                Number.parseFloat(cue.height) > 0 &&
                opaque(cue.backgroundColor)
            );
        });
        return {
            badges: underlined.map((plate) => seatOf(plate, "nameplate")),
            bars: bars.map((seat) => seatOf(seat, "board-center__seat")),
            roundOver:
                board?.querySelector(
                    ".board-overlay :is(.round-end-result, .seating:not(:has(.seating__confirm)))",
                ) !== null,
        };
    });
}

/**
 * One cue for the seat in turn: at most one seat's bar drawn on the centre and no badge underlined, exactly one while a decision is open on the board with no panel over it (a round plays), and none under
 * a replay's seating, a round's result or the game's end (no round plays); the live opening screen stands over a
 * round in play, its dealer cued.
 */
export function checkTurnCue(cues: TurnCues, board: BoardMeasure, report: PageReport): void {
    report.expect(
        cues.bars.length <= 1 && cues.badges.length === 0,
        `turn cues on more than one seat or on a badge: bars ${cues.bars.join(", ") || "none"}, badges ${cues.badges.join(", ") || "none"}`,
    );
    if (cues.roundOver) {
        report.expect(
            cues.bars.length + cues.badges.length === 0,
            `a seat cued in turn under a panel where no round plays: bars ${cues.bars.join(", ") || "none"}, badges ${cues.badges.join(", ") || "none"}`,
        );
    }
    if (board.timer !== null && board.overlay === null) {
        report.expect(
            cues.bars.length === 1,
            `a round plays with ${cues.bars.length} seat(s) cued in turn, not one`,
        );
    }
}

export function checkPlatesClear(board: BoardMeasure, report: PageReport): void {
    function touching(parts: readonly GroupedBox[], gap: number, part: string): string[] {
        return parts.flatMap(({ box: shown, group }) =>
            board.tilesClearOfPlates
                .filter(
                    ({ box: tile, group: area }) =>
                        !(board.racksNorths && area === `${group}-norths`) &&
                        near(shown, tile, gap),
                )
                .map((tile) => `${group} ${part} x ${tile.group} tile`),
        );
    }
    const pills = touching(board.platePills, PLATE_TILE_GAP, "plate");
    report.expect(
        pills.length === 0,
        `plates within ${PLATE_TILE_GAP}px of a tile: ${[...new Set(pills)].join(", ")}`,
    );
}

export function checkWaitsClear(board: BoardMeasure, report: PageReport): void {
    const touching = board.waitsRows.filter(({ box: row, group }) =>
        board.platePills.some(
            (pill) => pill.group === group && near(row, pill.box, PLATE_WAITS_GAP - EPSILON),
        ),
    );
    report.expect(
        touching.length === 0,
        `waits within ${PLATE_WAITS_GAP}px of their plate: ${touching.map(({ group }) => group).join(", ")}`,
    );
}

export function badgeAnchors(board: BoardMeasure): Readonly<Record<string, number>> {
    return Object.fromEntries(
        board.badges.flatMap(({ box, group }) => [
            [`${group} badge's left edge`, box.left],
            [`${group} badge's top edge`, box.top],
        ]),
    );
}

export function checkTopBadgeAlignment(board: BoardMeasure, report: PageReport): void {
    const top = board.platePills.find(({ group }) => group === "top")?.box;
    const right = board.platePills.find(({ group }) => group === "right")?.box;
    if (!top || !right) {
        return;
    }
    const topEnd = top.left + top.width;
    const rightEdge = right.left + right.width;
    report.expect(
        Math.abs(topEnd - rightEdge) <= EPSILON,
        `the top badge's pill ends at ${topEnd.toFixed(1)}px, the right one's at ${rightEdge.toFixed(1)}px`,
    );
}

/** Badge anchors hold across decisions; revealing the top hand changes its body's height and its badge's baseline. */
export function checkBadgePlaces(results: readonly TaskResult[]): string[] {
    const first = new Map<string, { page: string; value: number }>();
    const failures: string[] = [];
    for (const { page, report, viewport } of results.filter((result) =>
        result.page.startsWith("decisions-"),
    )) {
        for (const [edge, value] of Object.entries(BADGE_ANCHORS.read(report) ?? {})) {
            const key = `${viewport}: ${edge}`;
            const reference = first.get(key);
            if (reference === undefined) {
                first.set(key, { page, value });
            } else if (Math.abs(value - reference.value) > EPSILON) {
                failures.push(
                    `${key} stands at ${value.toFixed(1)}px on ${page}, at ${reference.value.toFixed(1)}px on ${reference.page}`,
                );
            }
        }
    }
    return failures;
}
