import { type Page } from "playwright";

import { type BoardMeasure, ownRiverUnderDecisions } from "../board-measure.ts";
import {
    type Box,
    EPSILON,
    MIN_ACTION_SIZE,
    contains,
    describeBox,
    findOverlaps,
    intersects,
    sameBox,
} from "../boxes.ts";
import { type PageReport } from "../model.ts";

/** The replay's text: the least font size in px each part reads at on a landscape board. */
const REPLAY_TEXT_PX: Readonly<Record<StatusPart, number>> = {
    end: 12,
    incomplete: 12,
};

/** The most lines each part wraps to on a desktop window, the narrow one's narrow left field included. */
const DESKTOP_TEXT_LINES: Readonly<Partial<Record<StatusPart, number>>> = {
    incomplete: 5,
};

/** The moves every board shows, the rounds' too where its chrome is the desktop's, and the options. */
const CORE_MOVES = [
    ".replay-controls__move--prevTurn",
    ".replay-controls__move--prev",
    ".replay-controls__play",
    ".replay-controls__move--next",
    ".replay-controls__move--nextTurn",
];
const END_MOVES = [".replay-controls__move--prevRound", ".replay-controls__move--nextRound"];
const VIEW_OPTION = ".replay-controls__option--view";
const ROUNDS_TOGGLE = ".replay-controls__option--rounds";
const TOOLS_OPTION = ".replay-controls__option--tools";
const CONTROLS_TOGGLE = ".replay-controls__toggle";
const OPTIONS = [ROUNDS_TOGGLE, TOOLS_OPTION];

type StatusPart = "end" | "incomplete";

/** Each part of the status drawn, by its selector: the incompleteness and its compact end mark. */
const STATUS_PARTS: Readonly<Record<StatusPart, string>> = {
    end: ".replay-status__incomplete-end",
    incomplete: ".replay-status__incomplete",
};

/** A part of the status as drawn: shown (drawn at least a line high), its size, lines and box. */
interface StatusText {
    readonly shown: boolean;
    readonly px: number;
    readonly lines: number;
    readonly box: Box;
}

/** A control as drawn: its box, and whether it shows (rendered and at least a pixel each way). */
interface ControlMeasure {
    readonly selector: string;
    readonly shown: boolean;
    readonly box: Box;
}

/** The replay's controls and its status in the notices' place: empty, or null, on a page without them. */
interface ReplayMeasure {
    /** Every move and option the bar's column (a phone's band) may show, by selector, drawn or not. */
    readonly band: readonly ControlMeasure[];
    /** The round list's close and its rows shown inside its scroll. */
    readonly listControls: readonly Box[];
    readonly roundList: Box | null;
    /** The notices' place, which holds the replay's status, and whether it overflows (with and without a way to scroll). */
    readonly place: {
        readonly box: Box;
        readonly clippedDown: boolean;
        readonly scrolls: boolean;
        readonly clippedAcross: boolean;
    } | null;
    readonly status: Box | null;
    /** The notices shown in the place, over the status. */
    readonly notices: readonly Box[];
    /** The parts present in the page, by name; a part absent from the page (no incompleteness) is missing. */
    readonly parts: Readonly<Partial<Record<StatusPart, StatusText>>>;
    /** The replay stands at its last stop of an incomplete recording. */
    readonly atEnd: boolean;
    /** The controls stand in a row over the table, where a toggle hides them. */
    readonly inRow: boolean;
    /** A game watched while it is played, whose page offers its options but no moves. */
    readonly observing: boolean;
}

export function measureReplay(page: Page): Promise<ReplayMeasure> {
    return page.evaluate(
        ({ bandSelectors, parts }) => {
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
            /** Each line's middle: its text's, which its line box centres whatever the leading. */
            // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
            function lineMiddles(element: Element): number[] {
                const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
                const rects: DOMRect[] = [];
                for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
                    const range = document.createRange();
                    range.selectNodeContents(node);
                    rects.push(...[...range.getClientRects()].filter((rect) => rect.height > 0));
                }
                const middles = rects
                    .map((rect) => rect.top + rect.height / 2)
                    .toSorted((first, second) => first - second);
                const lineGap = Math.min(...rects.map((rect) => rect.height)) / 2;
                return middles.filter(
                    (middle, index) => index === 0 || middle - middles[index - 1] > lineGap,
                );
            }
            const roundList = document.querySelector(".round-list");
            const roundRows = document.querySelector(".round-list__rows");
            const shownRows =
                roundRows === null
                    ? []
                    : [...roundRows.querySelectorAll(".round-list__row")].filter((row) => {
                          const shown = roundRows.getBoundingClientRect();
                          const { bottom, top } = row.getBoundingClientRect();
                          return top >= shown.top && bottom <= shown.bottom;
                      });
            const band = bandSelectors.flatMap((selector) => {
                const element = document.querySelector(selector);
                if (element === null) {
                    return [];
                }
                const { height, width } = element.getBoundingClientRect();
                return [
                    {
                        box: box(element),
                        selector,
                        shown: element.checkVisibility() && width >= 1 && height >= 1,
                    },
                ];
            });
            const status = document.querySelector(".replay-status");
            const notices = status?.closest(".board-notices") ?? null;
            const placeElement =
                notices !== null && getComputedStyle(notices).display === "contents"
                    ? status
                    : notices;
            const measured = Object.entries(parts).flatMap(([part, selector]) => {
                const element = document.querySelector(selector);
                if (element === null) {
                    return [];
                }
                const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
                const rect = element.getBoundingClientRect();
                const middles = lineMiddles(element);
                const shown =
                    element.checkVisibility() &&
                    element.textContent.trim() !== "" &&
                    rect.width > 1 &&
                    rect.height >= lineHeight * 0.9;
                return [
                    [
                        part,
                        {
                            box: box(element),
                            lines: middles.length,
                            px: Number.parseFloat(getComputedStyle(element).fontSize),
                            shown,
                        },
                    ],
                ];
            });
            return {
                atEnd: document.querySelector(".replay-status__incomplete--end") !== null,
                band,
                inRow: document.querySelector(".game-board[data-board-replay='row']") !== null,
                listControls: [
                    ...(roundList?.querySelectorAll(
                        ".round-list__close, .round-list__foot .round-list__row",
                    ) ?? []),
                    ...shownRows,
                ].map(box),
                notices: [...(placeElement?.querySelectorAll(".board-notice") ?? [])]
                    .filter((notice) => notice.checkVisibility())
                    .map(box),
                observing: document.querySelector(".game-board--observe") !== null,
                parts: Object.fromEntries(measured),
                place:
                    placeElement === null
                        ? null
                        : {
                              box: box(placeElement),
                              clippedAcross:
                                  placeElement.scrollWidth > placeElement.clientWidth + 1,
                              clippedDown:
                                  placeElement.scrollHeight > placeElement.clientHeight + 1,
                              scrolls: ["auto", "scroll"].includes(
                                  getComputedStyle(placeElement).overflowY,
                              ),
                          },
                roundList: roundList === null ? null : box(roundList),
                status: status === null ? null : box(status),
            };
        },
        {
            bandSelectors: [...CORE_MOVES, ...END_MOVES, VIEW_OPTION, ...OPTIONS, CONTROLS_TOGGLE],
            parts: STATUS_PARTS,
        },
    );
}

/** What a board must show of the replay: every move and option off a phone, and all but a phone's panel hides. */
interface ReplayState {
    /** Off a phone, whose right bar's column holds either end and the viewpoint too. */
    readonly desktop: boolean;
    /**
     * The panel-only exception: on a phone a panel over it takes all but the moves' row, so the options but the round
     * list's toggle hide, and the status is compact (the end's mark).
     */
    readonly compact: boolean;
    readonly inRow: boolean;
    readonly observing: boolean;
}

export function replayState(board: BoardMeasure, { inRow, observing }: ReplayMeasure): ReplayState {
    const desktop = board.family !== "phone";
    return { compact: !desktop && board.overlay !== null, desktop, inRow, observing };
}

/** The bar's or a phone's band's controls the board must show, by selector, in its state. */
export function expectedControls({
    compact,
    desktop,
    inRow,
    observing,
}: ReplayState): readonly string[] {
    if (observing) {
        return [VIEW_OPTION, TOOLS_OPTION];
    }
    return [
        ...CORE_MOVES,
        ...(desktop ? [...END_MOVES, VIEW_OPTION] : []),
        ...(compact ? [ROUNDS_TOGGLE] : OPTIONS),
        ...(inRow ? [CONTROLS_TOGGLE] : []),
    ];
}

/**
 * The replay's controls sit on the board and the screen: every control the board's state asks for shown, large enough
 * to tap and apart from one another, covering no tile, badge or the centre (but a desktop's own river, which its row
 * stands over as live decisions do), never under a panel over the board (so the
 * replay always moves on), and its round list on the board; the open list hides none of them from these checks.
 */
export function checkReplayControls(
    replay: ReplayMeasure,
    {
        board,
        screen,
        state,
    }: { readonly board: BoardMeasure; readonly screen: Box; readonly state: ReplayState },
    report: PageReport,
): void {
    const expected = expectedControls(state);
    const missing = expected.filter(
        (selector) =>
            !replay.band.some((control) => control.selector === selector && control.shown),
    );
    report.expect(missing.length === 0, `replay control(s) not shown: ${missing.join(", ")}`);
    const stray = replay.band.filter(
        ({ selector, shown }) =>
            selector === CONTROLS_TOGGLE && shown && !expected.includes(selector),
    );
    report.expect(stray.length === 0, "the controls' toggle shows where their row hides nothing");
    const band = replay.band.filter((control) => control.shown).map((control) => control.box);
    const controls = [...band, ...replay.listControls];
    const outside = controls.filter(
        (control) => !contains(screen, control) || !contains(board.board, control),
    );
    report.expect(
        outside.length === 0,
        `replay control(s) off the board or the screen: ${outside.map(describeBox).join(", ")}`,
    );
    const small = controls.filter(
        (control) =>
            control.width < MIN_ACTION_SIZE - EPSILON || control.height < MIN_ACTION_SIZE - EPSILON,
    );
    report.expect(
        small.length === 0,
        `replay controls under ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE}: ${small.map(describeBox).join(", ")}`,
    );
    const crowded = findOverlaps(
        band.map((control, index) => ({ box: control, group: `${index}` })),
    );
    report.expect(crowded.length === 0, `replay controls overlap: ${crowded.join(", ")}`);
    const ownRiver = state.desktop ? ownRiverUnderDecisions(board) : [];
    const table = [
        ...board.tiles
            .map(({ box }) => box)
            .filter((tile) => !ownRiver.some((under) => sameBox(under, tile))),
        ...board.nameplates,
        ...(board.center === null ? [] : [board.center]),
    ];
    const over = band.filter((control) => table.some((covered) => intersects(control, covered)));
    report.expect(
        over.length === 0,
        `replay control(s) over a tile, a badge or the centre: ${over.map(describeBox).join(", ")}`,
    );
    if (board.overlay !== null) {
        const { box: panel } = board.overlay;
        const under = band.filter((control) => intersects(control, panel));
        report.expect(
            under.length === 0,
            `the panel ${describeBox(panel)} covers replay control(s): ${under.map(describeBox).join(", ")}`,
        );
    }
    if (replay.roundList !== null) {
        report.expect(
            contains(board.board, replay.roundList),
            `the round list ${describeBox(replay.roundList)} leaves the board`,
        );
    }
}

/** The status's parts the board must show: an incomplete replay's note, its end's mark where compact. */
function expectedParts(replay: ReplayMeasure, { compact }: ReplayState): readonly StatusPart[] {
    const incomplete = replay.parts.incomplete === undefined ? [] : (["incomplete"] as const);
    const end = compact && replay.atEnd ? (["end"] as const) : [];
    return [...incomplete, ...end];
}

/** A part of the status the state asks for: shown, at its size, and within its lines on a desktop window. */
function checkStatusPart(
    part: StatusPart,
    { desktop, text }: { readonly desktop: boolean; readonly text: StatusText | undefined },
    report: PageReport,
): void {
    if (text === undefined || !text.shown) {
        report.expect(false, `the replay's ${part} is not shown`);
        return;
    }
    const floor = REPLAY_TEXT_PX[part];
    const most = desktop ? DESKTOP_TEXT_LINES[part] : undefined;
    report.expect(
        text.px >= floor && (most === undefined || text.lines <= most),
        `the replay's ${part} at ${text.px}px on ${text.lines} line(s), past ${floor}px${most === undefined ? "" : ` on ${most}`}`,
    );
}

/**
 * The replay's status in the notices' place: on the board and the screen, wholly inside its place under any notice,
 * which scrolls down where it is too short but never clips sideways or silently, over no replay control or panel (a
 * system message may cover the table); every part the state asks for shown at its size, within its lines on a desktop
 * window.
 */
export function checkReplayStatus(
    replay: ReplayMeasure,
    {
        board,
        desktop,
        screen,
        state,
    }: {
        readonly board: BoardMeasure;
        readonly desktop: boolean;
        readonly screen: Box;
        readonly state: ReplayState;
    },
    report: PageReport,
): void {
    const { place, status } = replay;
    if (place === null || status === null) {
        report.expect(false, "the replay shows no status in the notices' place");
        return;
    }
    report.expect(
        contains(screen, place.box) &&
            contains(board.board, place.box) &&
            contains(place.box, status),
        `the replay's status ${describeBox(status)} leaves its place ${describeBox(place.box)}, the board or the screen`,
    );
    report.expect(
        !place.clippedAcross && (!place.clippedDown || place.scrolls),
        "the replay's status overflows the notices' place sideways, or down with no way to scroll to it",
    );
    const over = replay.notices.filter(
        (notice) =>
            !contains(place.box, notice) || notice.top + notice.height > status.top + EPSILON,
    );
    report.expect(
        over.length === 0,
        `notice(s) not over the replay's status ${describeBox(status)} in its place: ${over.map(describeBox).join(", ")}`,
    );
    const band = replay.band.filter((control) => control.shown).map((control) => control.box);
    const covered = [...band, ...(board.overlay?.controls ?? []), ...board.menu];
    report.expect(
        !covered.some((box) => intersects(status, box)),
        `the replay's status ${describeBox(status)} covers a replay control, the panel's controls or the cog`,
    );
    for (const part of expectedParts(replay, state)) {
        checkStatusPart(part, { desktop, text: replay.parts[part] }, report);
    }
}
