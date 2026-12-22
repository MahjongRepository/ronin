import { type Page } from "playwright";

import { type BoardMeasure } from "../board-measure.ts";
import {
    type Box,
    EPSILON,
    MIN_ACTION_SIZE,
    type Size,
    describeBox,
    describeSize,
    sameBox,
} from "../boxes.ts";
import {
    type BoardRun,
    PageRecord,
    type PageReport,
    SELECTOR_TIMEOUT_MS,
    type Surface,
    type TaskResult,
} from "../model.ts";
import {
    checkReplayControls,
    checkReplayStatus,
    expectedControls,
    measureReplay,
    replayState,
} from "./replay-controls.ts";
import { PAGES } from "./replay-pages.ts";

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
    const controls = expectedControls({
        compact: false,
        desktop: true,
        inRow: false,
        observing: false,
    }).length;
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
