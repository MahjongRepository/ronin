import { type Page } from "playwright";

import { type BoardMeasure, measureBoxes } from "../board-measure.ts";
import {
    type Box,
    EPSILON,
    MIN_ACTION_SIZE,
    type Size,
    contains,
    describeBox,
    describeSize,
} from "../boxes.ts";
import {
    type BoardRun,
    PageRecord,
    type PageReport,
    type Surface,
    type TaskResult,
    type Viewport,
} from "../model.ts";
import { MIN_TEXT_PX } from "../text.ts";
import { PAGES } from "./panels-pages.ts";
import {
    checkResultNames,
    checkResultPaging,
    checkResultPanel,
    measureResultPanel,
    measureWrappedFigures,
} from "./panels-result.ts";

const PANEL_SIZE = new PageRecord<Size>();

/** The seating panel over the board (before the first deal or at the game's end): its controls and smallest text. */
interface SeatingMeasure {
    readonly panel: Box;
    readonly controls: readonly Box[];
    readonly minFontPx: number;
    /** A positive and a negative result, where the game's end shows one: the colour each shows and its tone's. */
    readonly tones: readonly ToneColour[];
}

interface ToneColour {
    readonly cell: string;
    readonly shown: string | null;
    readonly tone: string;
}

function checkOverlay(board: BoardMeasure, viewport: Viewport, report: PageReport): void {
    const { overlay } = board;
    if (overlay === null) {
        return;
    }
    report.expect(contains(board.board, overlay.box), "the overlay panel leaves the board");
    if (viewport.supported) {
        report.expect(
            overlay.scroll.width <= overlay.client.width + EPSILON &&
                overlay.scroll.height <= overlay.client.height + EPSILON,
            `the overlay panel's content overflows it: ${describeSize(overlay.scroll)} > ${describeSize(overlay.client)}`,
        );
    }
}

async function checkAfterShot(page: Page, report: PageReport): Promise<void> {
    await checkResultPaging(page, report);
}

function measureSeating(page: Page): Promise<SeatingMeasure | null> {
    return page.evaluate(() => {
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function box(element: Element): Box {
            const rect = element.getBoundingClientRect();
            return {
                height: rect.height,
                left: rect.left + window.scrollX,
                top: rect.top + window.scrollY,
                width: rect.width,
            };
        }
        const panel = document.querySelector(".board-overlay__panel:has(> .seating)");
        if (panel === null) {
            return null;
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function toneOf(token: string, within: Element): string {
            const probe = document.createElement("span");
            probe.style.color = `var(${token})`;
            within.append(probe);
            const { color } = getComputedStyle(probe);
            probe.remove();
            return color;
        }
        const toneCells = [
            ["result +", ".seating__result--positive", "--ronin-score-positive"],
            ["result −", ".seating__result--negative", "--ronin-score-negative"],
        ] as const;
        const tones = toneCells.map(([cell, selector, token]) => {
            const found = panel.querySelector(selector);
            return {
                cell,
                shown: found === null ? null : getComputedStyle(found).color,
                tone: toneOf(token, panel),
            };
        });
        const texts = [
            ...panel.querySelectorAll(
                ".seating__seat > *, .seating__action, .seating__note, .seating__countdown",
            ),
        ];
        return {
            controls: [...panel.querySelectorAll(".seating__action")].map(box),
            minFontPx: Math.min(
                ...texts.map((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
            ),
            panel: box(panel),
            tones,
        };
    });
}

/**
 * The seating panel reads: no text is under the floor, a game end's results show in their tones, and on a supported
 * landscape screen every way on is on the screen, inside the panel and large enough to tap.
 */
function checkSeating(
    seating: SeatingMeasure | null,
    { screen, viewport }: { readonly screen: Box; readonly viewport: Viewport },
    report: PageReport,
): void {
    if (seating === null) {
        return;
    }
    const offTone = seating.tones.filter(({ shown, tone }) => shown !== null && shown !== tone);
    report.expect(
        offTone.length === 0,
        `seating results not in their tone: ${offTone.map(({ cell, shown, tone }) => `${cell} ${shown} for ${tone}`).join(", ")}`,
    );
    report.expect(
        seating.minFontPx >= MIN_TEXT_PX,
        `seating text at ${seating.minFontPx}px, under ${MIN_TEXT_PX}px`,
    );
    if (!viewport.supported) {
        return;
    }
    const outside = seating.controls.filter(
        (control) => !contains(screen, control) || !contains(seating.panel, control),
    );
    report.expect(
        outside.length === 0,
        `${outside.length} seating control(s) off the panel or screen`,
    );
    const small = seating.controls.filter(
        (control) =>
            control.width < MIN_ACTION_SIZE - EPSILON || control.height < MIN_ACTION_SIZE - EPSILON,
    );
    report.expect(
        small.length === 0,
        `seating controls under ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE}: ${small.map(describeBox).join(", ")}`,
    );
}

/**
 * The panels over the board: inside it (over the cog), a round result fitting it whole,
 * the seating, and on a landscape board the names of a result's scores apart.
 */
async function checkBoard({ board, page, report, screen, viewport }: BoardRun): Promise<void> {
    checkOverlay(board, viewport, report);
    if (board.overlay !== null) {
        PANEL_SIZE.keep(report, board.overlay.box);
    }
    if (viewport.supported) {
        checkResultPanel(await measureResultPanel(page), report);
    }
    checkSeating(await measureSeating(page), { screen, viewport }, report);
    const wrapped = await measureWrappedFigures(page);
    report.expect(
        wrapped.length === 0,
        `result score figure(s) wrapped past one line: ${wrapped.join(", ")}`,
    );
    if (viewport.supported) {
        checkResultNames(
            await measureBoxes(page, ".board-overlay .round-end-result__score-name"),
            report,
        );
    }
}

function compareOpeningPanels(results: readonly TaskResult[]): string[] {
    return results.flatMap((live) => {
        if (live.page !== "decisions-game-start") {
            return [];
        }
        const replay = results.find(
            (result) => result.page === "replay-seating" && result.viewport === live.viewport,
        );
        if (replay === undefined) {
            return [];
        }
        const liveSize = PANEL_SIZE.read(live.report);
        const replaySize = PANEL_SIZE.read(replay.report);
        if (liveSize === undefined || replaySize === undefined) {
            return [`${live.viewport}: missing live or replay opening panel`];
        }
        return liveSize.width === replaySize.width && liveSize.height === replaySize.height
            ? []
            : [
                  `${live.viewport}: opening panel measures ${describeSize(liveSize)} live and ${describeSize(replaySize)} in replay`,
              ];
    });
}

/** The panels: round results, the seating (and the game's end on it), the leave question, an end, and the rotate panel. */
export const panelsSurface: Surface = {
    checkAfterShot,
    checkBoard,
    checkResults: compareOpeningPanels,
    pages: PAGES,
};
