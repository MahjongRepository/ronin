import { type Page } from "playwright";

import { type BoardMeasure, ownRiverUnderDecisions } from "../board-measure.ts";
import {
    type Box,
    EPSILON,
    MIN_ACTION_SIZE,
    type Size,
    contains,
    describeBox,
    describeSize,
    findOverlaps,
    intersects,
    sameBox,
} from "../boxes.ts";
import { BOARD_VISIBLE, expectTexts } from "../cases.ts";
import {
    type BoardCase,
    type BoardRun,
    GAME_ID,
    type PageCase,
    PageRecord,
    type PageReport,
    SELECTOR_TIMEOUT_MS,
    type Surface,
    type TaskResult,
} from "../model.ts";
import {
    FLOOR,
    FULLSCREEN_PHONE,
    LAPTOP_WINDOW,
    MID_DESKTOP,
    NARROW_DESKTOP,
    SAFARI_PHONE,
    SHORT_TABLET,
    UPRIGHT_PHONE,
    WORST_CASES,
} from "../viewports.ts";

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
const OPTIONS = [ROUNDS_TOGGLE, TOOLS_OPTION];

const REPLAY_MAX_STEPS = 300;
const REPLAY_LOCAL_MELDS = 2;
const FOUR_KANS_STEP = 13;
const FOUR_KANS_MELDS = 4;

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
    /** A game watched while it is played, whose page offers its options but no moves. */
    readonly observing: boolean;
}

/** A replay page story: the replay view as on its route, its replay answered from a generated fixture. */
function replayCase(story: string, extra: readonly string[]): BoardCase {
    return {
        kind: "board",
        name: `replay-${story.replaceAll("_", "-")}`,
        path: `/play/storybook/replay?state=${story}`,
        required: {
            visible: [...BOARD_VISIBLE, ".replay-controls__moves", ...extra],
        },
    };
}

/**
 * A replay page story that shows no board, loading or why the replay cannot be shown: its screen must read the words of
 * its own state, its retry offered exactly where one may help.
 */
function replayStateCase(
    story: string,
    texts: Readonly<Record<string, string>>,
    retry: boolean | null,
): PageCase {
    return {
        at: [UPRIGHT_PHONE],
        async check({ measure, page, report }) {
            await expectTexts(page, texts);
            if (retry !== null) {
                const offered = (await page.getByRole("button", { name: "Try again" }).count()) > 0;
                report.expect(
                    offered === retry,
                    retry
                        ? "the failure screen offers no retry"
                        : "the failure screen offers a retry",
                );
            }
            return `page ${measure.scrollWidth}x${measure.scrollHeight}`;
        },
        kind: "own",
        name: `replay-${story.replaceAll("_", "-")}`,
        path: `/play/storybook/replay?state=${story}`,
        required: {
            visible: [
                retry === null ? ".replay-state" : ".replay-state--failed .replay-state__links a",
                ...Object.keys(texts),
            ],
        },
    };
}

/** The step the replay shows within its round, as a number. */
async function replayStep(page: Page): Promise<number> {
    const text = await page.locator(".replay-status__step").textContent();
    const step = /Step (?<index>\d+) of/u.exec(text ?? "")?.groups?.index;
    if (step === undefined) {
        throw new Error(`the replay shows no step: ${text}`);
    }
    return Number(step);
}

/**
 * A story's `prepare` that requires the replay to stand at the stop its address names (`step`, from 0), which its
 * position counts from 1.
 */
function expectStep(step: number): (page: Page) => Promise<void> {
    return async (page) => {
        await page.waitForSelector(".replay-status__step", {
            state: "attached",
            timeout: SELECTOR_TIMEOUT_MS,
        });
        const shown = await replayStep(page);
        if (shown !== step + 1) {
            throw new Error(`the replay shows step ${shown}, not its address's ${step + 1}`);
        }
    };
}

/**
 * Next steps exactly once for each native activation, in the browser's own event order: a click (a press that steps
 * and the click it ends in), and Enter and Space on the focused button, which the page takes as the step.
 */
async function checkStepButton(page: Page): Promise<void> {
    const next = page.locator("[data-step='next']");
    const activations: readonly [string, () => Promise<void>][] = [
        ["a click", () => next.click()],
        ["Enter", () => next.press("Enter")],
        ["Space", () => next.press(" ")],
    ];
    for (const [name, activate] of activations) {
        const before = await replayStep(page);
        await activate();
        const after = await replayStep(page);
        if (after !== before + 1) {
            throw new Error(`${name} on Next stepped from ${before} to ${after}, not once`);
        }
    }
}

/**
 * A hands-hidden story's `prepare`: the tools' menu, opened and closed again, shows its hide-hands switch on, the one
 * place the page states it.
 */
async function expectHandsHidden(page: Page): Promise<void> {
    const tools = page.locator("[data-replay-tools-toggle]");
    await tools.click();
    await page.waitForSelector(".replay-tools__hands[aria-checked='true']", {
        state: "attached",
        timeout: SELECTOR_TIMEOUT_MS,
    });
    await tools.click();
    await page.waitForSelector(".replay-tools__hands", {
        state: "detached",
        timeout: SELECTOR_TIMEOUT_MS,
    });
}

/** The four kans' story stands at its stop with all four kans laid on the board and no result over it. */
async function expectFourKans(page: Page): Promise<void> {
    await expectStep(FOUR_KANS_STEP)(page);
    const melds = await page.locator(".game-board .meld").count();
    if (melds !== FOUR_KANS_MELDS) {
        throw new Error(`the board shows ${melds} meld group(s), not ${FOUR_KANS_MELDS}`);
    }
    if ((await page.locator(".game-board .board-overlay").count()) > 0) {
        throw new Error("the board shows a panel over the four kans");
    }
}

async function goToReplayEnd(page: Page): Promise<void> {
    await page.waitForSelector(".replay-controls", { timeout: SELECTOR_TIMEOUT_MS });
    await page.keyboard.press("End");
}

async function stepReplayToLocalMelds(page: Page): Promise<void> {
    await page.waitForSelector(".replay-controls", { timeout: SELECTOR_TIMEOUT_MS });
    await checkStepButton(page);
    for (let step = 0; step < REPLAY_MAX_STEPS; step += 1) {
        if ((await page.locator(".board-local .meld").count()) >= REPLAY_LOCAL_MELDS) {
            return;
        }
        await page.keyboard.press("ArrowRight");
    }
    throw new Error(`the replay never showed ${REPLAY_LOCAL_MELDS} local melds`);
}

async function toggleCompassDora(page: Page, from: boolean): Promise<void> {
    await page.getByRole("button", { exact: true, name: "Settings" }).click();
    await page.getByRole("tab", { name: "Board" }).click();
    await page.getByRole("switch", { checked: from, name: /Dora inside compass/u }).click();
    await page
        .getByRole("switch", { checked: !from, name: /Dora inside compass/u })
        .press("Escape");
}

async function reenableCompassDora(page: Page): Promise<void> {
    const score = page.locator(".board-center__score-line").first();
    async function scorePx(): Promise<number> {
        return Number.parseFloat(
            await score.evaluate((element) => getComputedStyle(element).fontSize),
        );
    }
    await page.locator(".game-board[data-board-family]").waitFor();
    await toggleCompassDora(page, true);
    const cornerPx = await scorePx();
    await toggleCompassDora(page, false);
    const insidePx = await scorePx();
    if (insidePx >= cornerPx) {
        throw new Error(
            `scores at ${insidePx}px with dora inside the compass, not smaller than the corner layout's ${cornerPx}px`,
        );
    }
}

/**
 * The replay's worst cases: its first stop wherever the live board's geometry is compared with it (the notch phone's
 * insets aside), a desktop's status where its lines bind (a damaged recording's), the open round list's desktop rows, a panel over the short tablet's board, and every other
 * story once, at the floor or, with no board, upright; upright a story with a board shows the rotate notice. A story a kept one shows in a harsher form is left out (an
 * incomplete recording, under the damaged one's longer words).
 */
const PAGES: readonly PageCase[] = [
    {
        ...replayCase("mid", [".board-center .board-dora--compass .tile__body"]),
        at: [MID_DESKTOP, SAFARI_PHONE],
        name: "replay-compass-dora",
        prepare: reenableCompassDora,
    },
    {
        at: [SAFARI_PHONE],
        kind: "board",
        name: "replay-live-compass-dora",
        path: "/play/storybook/replay?state=live",
        prepare: reenableCompassDora,
        required: {
            visible: [
                ...BOARD_VISIBLE,
                ".board-center .board-dora--compass .tile__body",
                ".board-center__live",
            ],
        },
    },
    {
        at: [UPRIGHT_PHONE],
        async check({ page, report }) {
            report.expect(
                await page.locator(".replay-board-mode").isHidden(),
                "the replay's board shows in a portrait viewport",
            );
            return "rotate notice";
        },
        kind: "own",
        name: "replay-rotate",
        path: "/play/storybook/replay?state=start",
        required: { visible: [".replay-rotate .rotate-panel__leave"] },
    },
    {
        ...replayCase("start", []),
        at: [...WORST_CASES, LAPTOP_WINDOW, NARROW_DESKTOP, SHORT_TABLET],
    },
    {
        ...replayCase("seating", []),
        at: [FLOOR, MID_DESKTOP],
        required: {
            visible: [".seating__name", ".seating__action", ".replay-controls__moves"],
        },
    },
    { ...replayCase("mid", []), prepare: expectStep(14) },
    replayCase("autoplay", [".replay-controls__play[aria-pressed='true']"]),
    { ...replayCase("viewpoint_hidden", []), prepare: expectHandsHidden },
    {
        ...replayCase("round_list", [".round-list__row[aria-current]", ".round-list__row--end"]),
        at: [FLOOR, MID_DESKTOP, SHORT_TABLET],
        longNames: true,
    },
    {
        ...replayCase("ends_on_result", [
            ".round-end-result__settle",
            ".replay-status__incomplete--end",
        ]),
        prepare: goToReplayEnd,
    },
    { ...replayCase("four_kans", []), at: [FLOOR, MID_DESKTOP], prepare: expectFourKans },
    {
        ...replayCase("damaged", [".replay-status__incomplete--end"]),
        at: [FLOOR, MID_DESKTOP],
        prepare: goToReplayEnd,
    },
    { ...replayCase("double_ron", [".round-end-result__next"]), at: [FLOOR, SHORT_TABLET] },
    {
        ...replayCase("result_hidden", [".round-end-result__settle"]),
        prepare: expectHandsHidden,
    },
    replayCase("game_end", [".seating__ending--tobi", ".seating__result--positive"]),
    replayStateCase("loading", { ".replay-state__detail": "Loading the replay…" }, null),
    replayStateCase(
        "waiting",
        { ".replay-state__detail": "Waiting for the replay to be saved…" },
        null,
    ),
    replayStateCase("not_found", { ".replay-state__title": "Replay not found" }, true),
    replayStateCase(
        "unreachable",
        {
            ".replay-state__detail": "The server could not be reached.",
            ".replay-state__title": "The replay could not be loaded",
        },
        true,
    ),
    replayStateCase(
        "unsupported",
        {
            ".replay-state__detail":
                'It was recorded in format "0.1", which this page cannot read.',
            ".replay-state__title": "This replay cannot be shown",
        },
        false,
    ),
    replayStateCase(
        "no_round",
        {
            ".replay-state__detail": "The recording stops before the first deal.",
            ".replay-state__title": "This replay holds no round",
        },
        false,
    ),
    {
        at: [FLOOR, FULLSCREEN_PHONE, LAPTOP_WINDOW],
        kind: "board",
        name: "replay",
        path: `/play/history/${GAME_ID}`,
        prepare: stepReplayToLocalMelds,
        required: { visible: [...BOARD_VISIBLE, ".board-local .meld", ".replay-controls"] },
    },
];

function measureReplay(page: Page): Promise<ReplayMeasure> {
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
            bandSelectors: [...CORE_MOVES, ...END_MOVES, VIEW_OPTION, ...OPTIONS],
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
    readonly observing: boolean;
}

function replayState(board: BoardMeasure, { observing }: ReplayMeasure): ReplayState {
    const desktop = board.family !== "phone";
    return { compact: !desktop && board.overlay !== null, desktop, observing };
}

/** The bar's or a phone's band's controls the board must show, by selector, in its state. */
function expectedControls({ compact, desktop, observing }: ReplayState): readonly string[] {
    if (observing) {
        return [VIEW_OPTION, TOOLS_OPTION];
    }
    return [
        ...CORE_MOVES,
        ...(desktop ? [...END_MOVES, VIEW_OPTION] : []),
        ...(compact ? [ROUNDS_TOGGLE] : OPTIONS),
    ];
}

/**
 * The replay's controls sit on the board and the screen: every control the board's state asks for shown, large enough
 * to tap and apart from one another, covering no tile, badge or the centre (but a desktop's own river, which its row
 * stands over as live decisions do), never under a panel over the board (so the
 * replay always moves on), and its round list on the board; the open list hides none of them from these checks.
 */
function checkReplayControls(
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
function checkReplayStatus(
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

/** The geometry the replay's board shares with live play's: the board's box, the centre's, a river and an own tile. */
interface SharedGeometry {
    readonly board: Box;
    readonly center: Box | null;
    readonly riverTile: number | null;
    readonly ownTile: Size | null;
    readonly barlessBandTooNarrow: boolean;
    readonly controlsInRightBar: boolean;
}

const SHARED_GEOMETRY = new PageRecord<SharedGeometry>();

/** The live game's own route at its turn, and the replay's pages whose board must lie as its board does. */
export const LIVE_REFERENCE = "game-turn";
export const SAME_AS_LIVE: ReadonlySet<string> = new Set(["replay-start", "replay"]);

/**
 * The shared geometry in the viewport's frame: a touch tab's page rests part way down its scroll room on the live and
 * replay routes alike, while a storybook may stand at its top, so page coordinates would differ by the rest alone.
 */
async function sharedGeometry(page: Page, board: BoardMeasure): Promise<SharedGeometry> {
    const layout = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>(".game-board");
        if (root === null) {
            throw new Error("Missing game board");
        }
        const style = getComputedStyle(root);
        const controls = root.querySelector(".replay-controls")?.getBoundingClientRect();
        const strip = root.querySelector(".board-strip--right")?.getBoundingClientRect();
        const center = root.querySelector(".board-center");
        const riverTile =
            center === null
                ? NaN
                : Number.parseFloat(getComputedStyle(center).getPropertyValue("--rw"));
        return {
            arrangement: root.dataset.boardArrangement,
            controlsPastStrip:
                controls !== undefined && strip !== undefined && controls.left >= strip.right,
            gap: Number.parseFloat(style.getPropertyValue("--geo-replay-gap")),
            groupGap: Number.parseFloat(style.getPropertyValue("--geo-replay-group-gap")),
            left: window.scrollX,
            riverTile: Number.isFinite(riverTile) ? riverTile : null,
            top: window.scrollY,
        };
    });
    function inViewport(shown: Box): Box {
        return { ...shown, left: shown.left - layout.left, top: shown.top - layout.top };
    }
    const controls = expectedControls({ compact: false, desktop: true, observing: false }).length;
    const rowWidth = controls * MIN_ACTION_SIZE + (controls - 2) * layout.gap + layout.groupGap;
    return {
        barlessBandTooNarrow:
            (layout.arrangement === "corner" || layout.arrangement === "pocket") &&
            board.decisionBand !== null &&
            board.decisionBand.box.width < rowWidth,
        board: inViewport(board.board),
        center: board.center === null ? null : inViewport(board.center),
        controlsInRightBar: layout.arrangement === "bars" && layout.controlsPastStrip,
        ownTile: board.localTileSizes[0] ?? null,
        riverTile: layout.riverTile,
    };
}

function sameLength(one: number | null, other: number | null): boolean {
    return one === null || other === null ? one === other : Math.abs(one - other) <= EPSILON;
}

function sameGeometry(first: SharedGeometry, second: SharedGeometry): boolean {
    const centers =
        first.center === null || second.center === null
            ? first.center === second.center
            : sameBox(first.center, second.center);
    return (
        sameBox(first.board, second.board) &&
        centers &&
        sameLength(first.ownTile?.width ?? null, second.ownTile?.width ?? null) &&
        sameLength(first.ownTile?.height ?? null, second.ownTile?.height ?? null) &&
        sameLength(first.riverTile, second.riverTile)
    );
}

function describeGeometry({ board, center, ownTile, riverTile }: SharedGeometry): string {
    return `board ${describeBox(board)}, centre ${center === null ? "none" : describeBox(center)}, own tile ${ownTile === null ? "none" : describeSize(ownTile)}, river tile ${riverTile ?? "none"}px`;
}

/**
 * The replay's board is live play's (the spec's Replay: its geometry identical): at each viewport where both were
 * measured in landscape, its box, its centre, its river tile and its own tile stand as the live game's at its turn.
 * A desktop replay keeps the side bars when its controls cannot fit side by side on the live board.
 */
function checkLiveGeometry(results: readonly TaskResult[]): string[] {
    return results.flatMap(({ page, report, viewport }) => {
        const replay = SHARED_GEOMETRY.read(report);
        if (!SAME_AS_LIVE.has(page) || replay === undefined) {
            return [];
        }
        const reference = results.find(
            (result) => result.page === LIVE_REFERENCE && result.viewport === viewport,
        );
        const live = reference === undefined ? undefined : SHARED_GEOMETRY.read(reference.report);
        if (live === undefined) {
            return [
                `${viewport}: ${page}'s board has no live ${LIVE_REFERENCE} measured at this viewport to match (check them together)`,
            ];
        }
        const keptBars =
            live.barlessBandTooNarrow &&
            replay.controlsInRightBar &&
            sameBox(live.board, replay.board) &&
            replay.riverTile !== null &&
            live.riverTile !== null &&
            replay.riverTile < live.riverTile;
        if (sameGeometry(live, replay) || keptBars) {
            return [];
        }
        return [
            `${viewport}: ${page}'s board is not the live game's: ${describeGeometry(replay)} against ${describeGeometry(live)}`,
        ];
    });
}

/** The overlay's tile unit (`.board-overlay`'s): its clamp in px, its hand and height in units, its chrome in rem. */
const OVERLAY_UNIT = { chromeRem: 3, handUnits: 1000, heightUnits: 640, max: 0.8, min: 0.25 };
const UNIT_EPSILON = 0.001;

/**
 * A seating panel over a replay's board at the desktop's chrome stands in the board's free box (`--geo-overlay-*`),
 * centred on the board, and its tile unit leaves the free box's sides beside it.
 */
async function checkSeatingField(page: Page, report: PageReport): Promise<void> {
    const field = await page.evaluate(() => {
        const board = document.querySelector(".game-board");
        const overlay = board?.querySelector(":scope > .board-overlay:has(.seating)") ?? null;
        const panel = overlay?.querySelector(":scope > .board-overlay__panel") ?? null;
        if (board === null || overlay === null || panel === null) {
            return null;
        }
        const boardStyle = getComputedStyle(board);
        const boardBox = board.getBoundingClientRect();
        const panelBox = panel.getBoundingClientRect();
        return {
            height: board.clientHeight,
            left: Number.parseFloat(boardStyle.getPropertyValue("--geo-overlay-left")),
            panelLeft: panelBox.left - boardBox.left,
            panelRight: panelBox.right - boardBox.left,
            rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
            right: Number.parseFloat(boardStyle.getPropertyValue("--geo-overlay-right")),
            unit: Number.parseFloat(getComputedStyle(overlay).getPropertyValue("--board-unit")),
            width: board.clientWidth,
        };
    });
    if (field === null) {
        return;
    }
    const { height, left, panelLeft, panelRight, rem, right, unit, width } = field;
    report.expect(
        panelLeft >= left - EPSILON && panelRight <= width - right + EPSILON,
        `the replay's seating spans ${panelLeft}-${panelRight}px, outside its free box ${left}-${width - right}px`,
    );
    report.expect(
        Math.abs(panelLeft + panelRight - width) <= 2 * EPSILON,
        `the replay's seating spans ${panelLeft}-${panelRight}px, not centred on the ${width}px board`,
    );
    const expected = Math.min(
        OVERLAY_UNIT.max,
        Math.max(
            OVERLAY_UNIT.min,
            Math.min(
                (width - OVERLAY_UNIT.chromeRem * rem - left - right) / OVERLAY_UNIT.handUnits,
                height / OVERLAY_UNIT.heightUnits,
            ),
        ),
    );
    report.expect(
        Math.abs(unit - expected) <= UNIT_EPSILON,
        `the replay's seating takes a tile unit of ${unit}px, not its free box's ${expected.toFixed(4)}px`,
    );
}

/** The replay's controls and status on a supported screen. */
async function checkBoard({ board, page, report, screen, viewport }: BoardRun): Promise<void> {
    SHARED_GEOMETRY.keep(report, await sharedGeometry(page, board));
    const replay = await measureReplay(page);
    if (replay.band.length === 0 || !viewport.supported) {
        return;
    }
    const state = replayState(board, replay);
    checkReplayControls(replay, { board, screen, state }, report);
    checkReplayStatus(replay, { board, desktop: viewport.desktop, screen, state }, report);
    if (state.desktop) {
        await checkSeatingField(page, report);
    }
}

const POINTER_VIEW_PAGE = "state=mid";
const VIEWABLE_SEATS = ["right", "top", "left"] as const;
const BOTTOM_PLAYER = ".nameplate--bottom .nameplate__name";

async function waitForBottomPlayer(page: Page, name: string): Promise<boolean> {
    return page
        .waitForFunction(
            ({ selector, wanted }) => document.querySelector(selector)?.textContent === wanted,
            { selector: BOTTOM_PLAYER, wanted: name },
            { timeout: SELECTOR_TIMEOUT_MS },
        )
        .then(() => true)
        .catch(() => false);
}

async function pointerViewsFrom(
    page: Page,
    seat: (typeof VIEWABLE_SEATS)[number],
    target: string,
): Promise<string | null> {
    const name = await page.locator(`.nameplate--${seat} .nameplate__name`).textContent();
    const box = await page.locator(target).boundingBox();
    if (name === null || box === null) {
        return `the ${seat} seat shows no ${target} to press`;
    }
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    return (await waitForBottomPlayer(page, name))
        ? null
        : `a pointer's press at the centre of ${target} did not view from ${name}'s seat`;
}

async function checkPointerViews(page: Page, report: PageReport): Promise<void> {
    if (!page.url().includes(POINTER_VIEW_PAGE)) {
        return;
    }
    for (const seat of VIEWABLE_SEATS) {
        const failure = await pointerViewsFrom(page, seat, `.nameplate--${seat} .nameplate__pill`);
        report.expect(failure === null, failure ?? "");
    }
    const failure = await pointerViewsFrom(
        page,
        "top",
        ".board-center__seat--top .board-center__score-line--view",
    );
    report.expect(failure === null, failure ?? "");
}

/** The replay page: its stories, its states without a board, and the route stepped to the local melds. */
export const replaySurface: Surface = {
    checkAfterShot: checkPointerViews,
    checkBoard,
    checkResults: checkLiveGeometry,
    pages: PAGES,
};
