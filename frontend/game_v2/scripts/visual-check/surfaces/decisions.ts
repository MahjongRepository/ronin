import { type Page } from "playwright";

import { type BoardMeasure, ownRiverUnderDecisions, rightStripTiles } from "../board-measure.ts";
import {
    type Box,
    EPSILON,
    MIN_ACTION_SIZE,
    contains,
    describeBox,
    grown,
    intersects,
    sameBox,
} from "../boxes.ts";
import { ACTION, BOARD_VISIBLE, SHOWN_RESULT_COUNTDOWN, decisionCase } from "../cases.ts";
import {
    type BoardRun,
    GAME_ID,
    type LiveCheckpoint,
    type PageCase,
    PageRecord,
    type PageReport,
    type PageRun,
    SELECTOR_TIMEOUT_MS,
    type Surface,
    type TaskResult,
} from "../model.ts";
import { checkVisible } from "../page-checks.ts";
import {
    BROWSER_PHONES,
    FLOOR,
    FULLSCREEN_PHONE,
    LAPTOP_WINDOW,
    LARGE_DESKTOP,
    MID_DESKTOP,
    NARROW_DESKTOP,
    NOTCH_PHONE,
    SHORT_TABLET,
    SHORT_UPRIGHT,
    SQUARE_DESKTOP,
    TALL_WINDOW,
    ULTRAWIDE,
    UPRIGHT_PHONE,
    VIEWPORTS,
    WORST_CASES,
} from "../viewports.ts";

/** The least room between a decision control and any tile outside the controls, so a tap meant for one never lands on the other. */
const MIN_CONTROL_TILE_GAP = 4;
const PHONE_FURITEN_RESERVE = 88;
/** A phone's timer's backing stands this far over the bottom row's foot (px). */
const PHONE_TIMER_FOOT = 4;
const PHONE_FURITEN_HEIGHT = 18;
/**
 * A decision story and its expired state, whose controls and timer stay where the open one's stand.
 */
const CONTROL_FAMILIES: readonly string[] = ["decisions-anchor-call"];
/**
 * Pages showing the riichi toggle off and then pressed, which must stand in one place on a phone: pressing it never
 * moves it.
 */
const TOGGLE_FAMILIES: readonly (readonly [string, string])[] = [
    ["decisions-anchor-riichi-off", "decisions-anchor-riichi"],
];

/** A toggle (the riichi toggle): the state it announces and whether its stick icon is lit, as a toggle that is on. */
interface ToggleMeasure {
    readonly pressed: boolean;
    readonly lit: boolean;
}

/** The decision controls' boxes and then the timer's, where a page showed a decision in landscape. */
const CONTROL_PLACES = new PageRecord<readonly Box[]>();
/** The decision's first toggle's box, or null without one, where a page measured a board in landscape. */
const TOGGLE_PLACES = new PageRecord<Box | null>();

async function switchChecked(page: Page, name: string): Promise<boolean> {
    return (await page.getByRole("switch", { name }).getAttribute("aria-checked")) === "true";
}

async function checkKanChoiceSizes(page: Page): Promise<void> {
    const kan = page.locator(`${ACTION}--kan`);
    await kan.waitFor();
    const button = await kan.boundingBox();
    await kan.click();
    await page.locator(`${ACTION}--back`).waitFor();
    const choices = await kan.evaluateAll((buttons) =>
        buttons.map((element) => {
            const { width, height } = element.getBoundingClientRect();
            return { height, width };
        }),
    );
    if (
        button === null ||
        choices.length !== 2 ||
        choices.some(({ width, height }) => width !== button.width || height !== button.height)
    ) {
        throw new Error(
            `Kan button ${JSON.stringify(button)} and tile choices ${JSON.stringify(choices)} must have matching sizes`,
        );
    }
}

/**
 * The play switches by keyboard: Shift+Tab from the hand's first tile reaches one within a few presses (no focus moved
 * for the player), and Space and Enter on the focused Auto win each turn it once, sending nothing; it ends on, as the
 * story opened.
 */
async function checkSwitchKeys(page: Page): Promise<void> {
    await page.waitForSelector(".play-switch", { timeout: SELECTOR_TIMEOUT_MS });
    await page.locator(".board-local .hand-tile").first().focus();
    let reached = false;
    for (let press = 0; press < 4 && !reached; press += 1) {
        await page.keyboard.press("Shift+Tab");
        reached = await page.evaluate(
            () => document.activeElement?.classList.contains("play-switch") ?? false,
        );
    }
    if (!reached) {
        throw new Error("Shift+Tab from the hand never reached a play switch");
    }
    const autoWin = page.getByRole("switch", { name: "Auto win" });
    for (const [key, expected] of [
        [" ", false],
        ["Enter", true],
    ] as const) {
        await autoWin.press(key);
        if ((await switchChecked(page, "Auto win")) !== expected) {
            throw new Error(`${key === " " ? "Space" : key} on Auto win did not turn it once`);
        }
    }
    if ((await page.locator(".decisions-storybook__sent").count()) > 0) {
        throw new Error("turning a play switch sent a message");
    }
    await autoWin.blur();
}

/** The live game at a checkpoint of the seat transcript, on its own route, its socket mocked. */
function gameCase(checkpoint: LiveCheckpoint, shown: string): PageCase {
    return {
        check: checkGame,
        checkpoint,
        kind: "own",
        name: `game-${checkpoint}`,
        path: `/play/${GAME_ID}`,
        required: {
            attached: [
                ".game__rotate .rotate-panel__seconds",
                shown,
                ".game__play .decision-controls__countdown",
            ],
            visible: [],
        },
    };
}

/** Where the live board's geometry is held to the replay's (`checkLiveGeometry`), and its rotate panel shown. */
const LIVE_AT = [
    ...WORST_CASES,
    NOTCH_PHONE,
    FULLSCREEN_PHONE,
    LAPTOP_WINDOW,
    NARROW_DESKTOP,
    SHORT_TABLET,
    UPRIGHT_PHONE,
    TALL_WINDOW,
    SHORT_UPRIGHT,
] as const;

/**
 * The live board's worst cases: the anchor's call offer at the viewports guarding a path of the layout, its turn
 * beside it at the notch phone and the laptop window so the badges' places are compared there, the anchor's three
 * checkpoints at the spec's three viewports (the review recipe's shots), the riichi toggle off beside it at the
 * floor and the notch phone so its pin is compared at both, the pages a check across pages compares at the
 * floor and the mid desktop, and every other decision once at the floor. A
 * decision whose controls a kept one shows in a denser state is left out (a ron prompt, an own turn, a riichi pick, a
 * kuikae turn, a turn in the bank, a chiihou offer, a seat back).
 */
const PAGES: readonly PageCase[] = [
    {
        ...decisionCase("anchor_turn", [".hand-tile--selectable", ".decision-controls__countdown"]),
        at: [FLOOR, NOTCH_PHONE, FULLSCREEN_PHONE, MID_DESKTOP, LAPTOP_WINDOW, ...BROWSER_PHONES],
        contrast: true,
    },
    {
        ...decisionCase("anchor_call", [ACTION, ".decision-controls__countdown"]),
        at: [
            ...WORST_CASES,
            NOTCH_PHONE,
            LAPTOP_WINDOW,
            NARROW_DESKTOP,
            ULTRAWIDE,
            ...BROWSER_PHONES,
        ],
        contrast: true,
    },
    {
        ...decisionCase("anchor_riichi", [
            `${ACTION}[aria-pressed="true"]`,
            ".hand-tile--disabled",
        ]),
        at: [FLOOR, NOTCH_PHONE, MID_DESKTOP],
        contrast: true,
    },
    {
        ...decisionCase("turn_in_bank", [".decision-controls__bank--draining"]),
        at: [FLOOR, ...BROWSER_PHONES],
    },
    {
        ...decisionCase("anchor_riichi_off", [`${ACTION}[aria-pressed="false"]`]),
        at: [FLOOR, NOTCH_PHONE],
        contrast: true,
    },
    {
        ...decisionCase("anchor_call_passed", []),
        at: [FLOOR, MID_DESKTOP],
        prepare: async (page) => {
            await page.waitForSelector(".game-board");
            await page.waitForSelector(".decision-controls", { state: "detached" });
        },
    },
    {
        ...decisionCase("anchor_call_expired", [ACTION, ".decision-controls__countdown--expired"]),
        at: [FLOOR, MID_DESKTOP],
    },
    decisionCase("call_prompt", [ACTION, ".decision-controls__countdown"]),
    {
        ...decisionCase("anchor_pon_declared", []),
        at: [FLOOR, MID_DESKTOP],
        prepare: async (page) => {
            await page.waitForSelector(".game-board");
            await page.waitForSelector(".decision-controls, .board-callout", { state: "detached" });
        },
    },
    {
        ...decisionCase("kan_offer", [`${ACTION}--kan .tile`, ".decision-controls__countdown"]),
        at: [FLOOR, NARROW_DESKTOP, LARGE_DESKTOP],
        prepare: checkKanChoiceSizes,
    },
    decisionCase("chankan_prompt", [ACTION]),
    decisionCase("riichi_turn", [
        ACTION,
        ".board-furiten__word",
        ".hand-tile--selectable",
        ".decision-controls__bank",
    ]),
    {
        ...decisionCase("switches_furiten", [
            ".play-switch--on .play-switch__lamp",
            ".board-furiten__word",
        ]),
        at: [FLOOR, MID_DESKTOP, SQUARE_DESKTOP],
        contrast: true,
        prepare: checkSwitchKeys,
    },
    decisionCase("discard_pending", [".hand-tile--selected"]),
    decisionCase("kyuushu_offer", [
        `${ACTION}[aria-label="Abortive draw"]`,
        ".decision-controls__countdown",
    ]),
    decisionCase("tenhou_offer", [
        `${ACTION}[aria-label="Tsumo"]`,
        ".decision-controls__countdown",
    ]),
    decisionCase("tenhou_result", [".round-end-result__confirm", SHOWN_RESULT_COUNTDOWN]),
    decisionCase("player_left", [".nameplate--away"]),
    decisionCase("player_back", [".board-notice--success"]),
    {
        ...decisionCase("replaced", [
            ".failure-panel__leave",
            ".failure-panel__title",
            ".failure-panel__detail",
            ".game-menu__alert.status-disconnected",
        ]),
    },
    gameCase("prompt", ".game__play .decision-controls__action"),
    { ...gameCase("turn", ".game__play .board-local .hand-tile--selectable"), at: LIVE_AT },
];

function measureToggles(page: Page): Promise<readonly ToggleMeasure[]> {
    return page.evaluate(() => {
        const board = document.querySelector(".game-board");
        const toggles = board?.querySelectorAll(".decision-controls__action[aria-pressed]") ?? [];
        return [...toggles].map((toggle) => ({
            lit: [...toggle.querySelectorAll(".board-stick-icon")].some(
                (icon) => getComputedStyle(icon).opacity === "1",
            ),
            pressed: toggle.getAttribute("aria-pressed") === "true",
        }));
    });
}

/**
 * Decision buttons and a round result's confirm sit wholly on the board and the screen, large enough to tap; every
 * decision button wholly inside its band, never scrolled or clipped out of it, clear of every tile but the own river's,
 * and, the timer too, off the centre, a desktop's notices' toasts' place, the left bar's notices, furiten and switches,
 * and the cog.
 */
function checkActions(board: BoardMeasure, screen: Box, report: PageReport): void {
    const { decisionBand } = board;
    if (decisionBand !== null) {
        const cut = decisionBand.buttons.filter((button) => !contains(decisionBand.box, button));
        report.expect(
            cut.length === 0,
            `decision button(s) outside their band ${describeBox(decisionBand.box)}: ${cut.map(describeBox).join(", ")}`,
        );
    }
    const outside = [...board.actions, ...(board.timer ? [board.timer] : [])].filter(
        (action) => !contains(board.board, action) || !contains(screen, action),
    );
    report.expect(
        outside.length === 0,
        `${outside.length} decision button(s) or the timer off the board or screen`,
    );
    const small = board.actions.filter(
        (action) =>
            action.width < MIN_ACTION_SIZE - EPSILON || action.height < MIN_ACTION_SIZE - EPSILON,
    );
    report.expect(
        small.length === 0,
        `decision buttons under ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE}: ${small.map(describeBox).join(", ")}`,
    );
    const buttons = decisionBand?.buttons ?? [];
    const overlapping = buttons.filter((button, index) =>
        buttons.some((other, otherIndex) => otherIndex !== index && intersects(button, other)),
    );
    report.expect(
        overlapping.length === 0,
        `decision buttons over each other: ${overlapping.map(describeBox).join(", ")}`,
    );
    const { timer } = board;
    const overTimer = timer === null ? [] : buttons.filter((button) => intersects(button, timer));
    report.expect(
        overTimer.length === 0,
        `decision button(s) over the timer: ${overTimer.map(describeBox).join(", ")}`,
    );
    const mayCover = [...ownRiverUnderDecisions(board), ...rightStripTiles(board)];
    const tiles = [...board.otherTiles, ...board.localTiles].filter(
        (tile) => !mayCover.some((covered) => sameBox(covered, tile)),
    );
    const crowded = [...(decisionBand?.buttons ?? []), ...(timer === null ? [] : [timer])].filter(
        (control) => tiles.some((tile) => intersects(grown(control, MIN_CONTROL_TILE_GAP), tile)),
    );
    report.expect(
        crowded.length === 0,
        `decision control(s) within ${MIN_CONTROL_TILE_GAP}px of a tile: ${crowded.map(describeBox).join(", ")}`,
    );
    const keptClear = [
        board.center,
        board.reservedToastsPlace,
        board.furiten,
        board.noticesField,
        ...board.switches.map((control) => control.box),
        ...board.menu,
    ].filter((place) => place !== null);
    const intruding = [...buttons, ...(timer === null ? [] : [timer])].filter((control) =>
        keptClear.some((place) => intersects(control, place)),
    );
    report.expect(
        intruding.length === 0,
        `decision button(s) or the timer over the centre, the toasts' place, the left bar's block or the cog: ${intruding.map(describeBox).join(", ")}`,
    );
}

/** The columns and rows four play switches stand in by the form the geometry emitted: a phone's block, else a column. */
const SWITCH_GRID: Readonly<Record<string, Readonly<Record<"columns" | "rows", number>>>> = {
    block: { columns: 2, rows: 2 },
};
const SWITCH_COLUMN = { columns: 1, rows: 4 };

/**
 * The play switches sit wholly on the board and the screen, each large enough to tap, clear of every tile by the gap
 * a decision control keeps and off every decision control and the timer, and each shows the state it announces apart
 * from colour (its lamp's shape) and by its fill.
 */
function checkSwitches(board: BoardMeasure, screen: Box, report: PageReport): void {
    const { switches } = board;
    if (switches.length === 0) {
        return;
    }
    const boxes = switches.map((control) => control.box);
    const columns = new Set(boxes.map((box) => Math.round(box.left)));
    const rows = new Set(boxes.map((box) => Math.round(box.top)));
    const wanted = SWITCH_GRID[board.switchesForm] ?? SWITCH_COLUMN;
    report.expect(
        columns.size === wanted.columns && rows.size === Math.min(wanted.rows, boxes.length),
        `play switches stand in ${columns.size} column(s) and ${rows.size} row(s), not as their ${board.switchesForm} form`,
    );
    const outside = boxes.filter((box) => !contains(board.board, box) || !contains(screen, box));
    report.expect(
        outside.length === 0,
        `${outside.length} play switch(es) off the board or screen`,
    );
    const small = boxes.filter(
        (box) => box.width < MIN_ACTION_SIZE - EPSILON || box.height < MIN_ACTION_SIZE - EPSILON,
    );
    report.expect(
        small.length === 0,
        `play switches under ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE}: ${small.map(describeBox).join(", ")}`,
    );
    const tiles = [...board.otherTiles, ...board.localTiles];
    const controls = [...board.actions, ...(board.timer ? [board.timer] : [])];
    const crowded = boxes.filter(
        (box) =>
            tiles.some((tile) => intersects(grown(box, MIN_CONTROL_TILE_GAP), tile)) ||
            controls.some((control) => intersects(box, control)),
    );
    report.expect(
        crowded.length === 0,
        `play switch(es) within ${MIN_CONTROL_TILE_GAP}px of a tile or over a decision control: ${crowded.map(describeBox).join(", ")}`,
    );
    const misread = switches.filter(
        (control) => control.bar !== control.checked || control.filled !== control.checked,
    );
    report.expect(
        misread.length === 0,
        `play switch(es) whose lamp or fill does not show their state: ${misread.map((control) => describeBox(control.box)).join(", ")}`,
    );
}

/** A toggle's stick icon is lit exactly while it is pressed and faint otherwise, so its state reads at a glance. */
function checkToggles(toggles: readonly ToggleMeasure[], report: PageReport): void {
    const misread = toggles.filter((toggle) => toggle.lit !== toggle.pressed);
    report.expect(
        misread.length === 0,
        `${misread.length} toggle(s) whose stick icon's light does not match the toggle's state`,
    );
}

async function isShown(page: Page, selector: string): Promise<boolean> {
    return page.locator(selector).first().isVisible();
}

async function checkGame(run: PageRun, checkLiveBoard: () => Promise<string>): Promise<string> {
    const { measure, page, report, viewport } = run;
    const seconds = Number(
        await page.locator(".game__rotate .rotate-panel__seconds").textContent(),
    );
    report.expect(seconds > 0, `the open decision's countdown reads ${seconds}`);
    const { portrait } = viewport;
    report.expect(
        (await isShown(page, ".game__rotate")) === portrait,
        portrait ? "the rotate panel is hidden in a portrait viewport" : "the rotate panel shows",
    );
    report.expect(
        (await isShown(page, ".game__play")) === !portrait,
        portrait ? "the table shows in a portrait viewport" : "the table is hidden",
    );
    if (!portrait) {
        await checkVisible(
            page,
            [...BOARD_VISIBLE, ".game__play .decision-controls__countdown"],
            report,
        );
        return `countdown ${seconds}, ${await checkLiveBoard()}`;
    }
    await checkVisible(
        page,
        [".game__rotate .rotate-panel__seconds", ".game__rotate .rotate-panel__leave"],
        report,
    );
    const panel = await page.evaluate(() => {
        const element = document.querySelector(".game__rotate");
        if (element === null) {
            return null;
        }
        const { height, left, top, width } = element.getBoundingClientRect();
        return {
            clientHeight: element.clientHeight,
            rect: { height, left, top, width },
            scrollHeight: element.scrollHeight,
        };
    });
    report.expect(panel !== null, "no .game__rotate");
    if (panel !== null) {
        const screen = { height: measure.innerHeight, left: 0, top: 0, width: measure.innerWidth };
        report.expect(
            contains(panel.rect, screen) && contains(screen, panel.rect),
            `the rotate panel ${describeBox(panel.rect)} does not cover the viewport`,
        );
        report.expect(
            panel.scrollHeight <= panel.clientHeight + EPSILON,
            "the rotate panel's content needs scrolling",
        );
    }
    return `countdown ${seconds}, rotate panel shown`;
}

/**
 * A decision's controls and timer stand where they stood while it was open once it has run out
 * (`CONTROL_FAMILIES`), at each viewport.
 */
/** A box's foot's centre, as a box of no size: a phone's timer backing grows up and out from it around what it shows. */
function footCentre(box: Box): Box {
    return { height: 0, left: box.left + box.width / 2, top: box.top + box.height, width: 0 };
}

function checkControlPlaces(results: readonly TaskResult[]): string[] {
    return CONTROL_FAMILIES.flatMap((family) => {
        const members = results.flatMap(({ page, report, viewport }) => {
            const places = CONTROL_PLACES.read(report);
            return (page === family || page === `${family}-expired`) && places !== undefined
                ? [{ page, places, viewport }]
                : [];
        });
        return members.flatMap(({ page, places, viewport }) => {
            const open = members.find(
                (member) => member.page === family && member.viewport === viewport,
            );
            const expected = open?.places;
            if (page === family || expected === undefined) {
                return [];
            }
            const moved =
                places.length !== expected.length ||
                places.some(
                    (place, index) =>
                        Math.abs(place.left - expected[index].left) > EPSILON ||
                        Math.abs(place.top - expected[index].top) > EPSILON ||
                        Math.abs(place.width - expected[index].width) > EPSILON ||
                        Math.abs(place.height - expected[index].height) > EPSILON,
                );
            return moved
                ? [
                      `${viewport}: ${page}'s controls or timer stand apart from ${family}'s: ${places.map(describeBox).join(", ")}`,
                  ]
                : [];
        });
    });
}

/** The landscape phones, whose column and band the toggle pin is about. */
const LANDSCAPE_PHONES: ReadonlySet<string> = new Set(
    VIEWPORTS.filter((viewport) => !viewport.desktop && !viewport.portrait).map(({ name }) => name),
);

/** A landscape phone's toggle stands where it stood before it was pressed (`TOGGLE_FAMILIES`). */
function checkTogglePlaces(results: readonly TaskResult[]): string[] {
    return TOGGLE_FAMILIES.flatMap(([off, on]) =>
        results
            .filter(({ page, viewport }) => page === on && LANDSCAPE_PHONES.has(viewport))
            .flatMap(({ report, viewport }) => {
                const before = results.find(
                    (result) => result.page === off && result.viewport === viewport,
                );
                const [was, is] = [
                    before === undefined ? undefined : TOGGLE_PLACES.read(before.report),
                    TOGGLE_PLACES.read(report) ?? null,
                ];
                if (was === undefined || was === null || is === null) {
                    return before === undefined
                        ? []
                        : [`${viewport}: ${on} or ${off} shows no toggle`];
                }
                return sameBox(was, is)
                    ? []
                    : [
                          `${viewport}: the toggle moves when pressed, ${describeBox(was)} on ${off}, ${describeBox(is)} on ${on}`,
                      ];
            }),
    );
}

function checkFuritenMark(board: BoardMeasure, report: PageReport): void {
    const { family, furiten, noticesField, switches } = board;
    if (furiten === null || family !== "phone") {
        return;
    }
    report.expect(contains(board.board, furiten), "the furiten mark stands off the board");
    report.expect(
        furiten.width <= PHONE_FURITEN_RESERVE && furiten.height <= PHONE_FURITEN_HEIGHT,
        `the furiten mark overflows its ${PHONE_FURITEN_RESERVE}x${PHONE_FURITEN_HEIGHT} box: ${describeBox(furiten)}`,
    );
    report.expect(
        switches.every(({ box }) => !intersects(furiten, box)),
        `the furiten mark meets the switches: ${describeBox(furiten)}`,
    );
    report.expect(
        noticesField === null || !intersects(furiten, noticesField),
        `the furiten mark meets the notices' field: ${describeBox(furiten)}`,
    );
}

function checkCallColumns(board: BoardMeasure, report: PageReport): void {
    if (board.family === "phone") {
        checkPhoneCallColumns(board, report);
        return;
    }
    const { decisionBand, pass, timer } = board;
    if (decisionBand === null || pass === null || timer === null) {
        return;
    }
    const stride = timer.left - pass.left;
    report.expect(
        Math.abs(timer.width - pass.width) <= EPSILON &&
            Math.abs(timer.height - pass.height) <= EPSILON,
        "the timer must occupy one call-button slot",
    );
    expectColumns(decisionBand.buttons, { anchor: timer.left, stride }, report);
}

/**
 * A phone's calls stand in columns from Pass at the band's right end, their stride the bottom row's; its timer stands
 * right of them over the drawn tile, its foot `PHONE_TIMER_FOOT` over Pass's and clear of it, its digits inside its
 * backing.
 */
function checkPhoneCallColumns(
    { decisionBand, pass, timer, timerDigits }: BoardMeasure,
    report: PageReport,
): void {
    if (timer !== null && timerDigits !== null) {
        report.expect(
            timerDigits.left >= timer.left - EPSILON &&
                timerDigits.left + timerDigits.width <= timer.left + timer.width + EPSILON,
            `the timer's digits overflow its column: ${describeBox(timerDigits)} in ${describeBox(timer)}`,
        );
    }
    if (decisionBand === null || pass === null || timer === null) {
        return;
    }
    report.expect(
        Math.abs(timer.top + timer.height - (pass.top + pass.height - PHONE_TIMER_FOOT)) <=
            EPSILON && timer.left >= pass.left + pass.width + MIN_CONTROL_TILE_GAP - EPSILON,
        `the timer must stand level with Pass, clear right of the calls: ${describeBox(timer)}`,
    );
    const strides = decisionBand.buttons
        .filter((button) => Math.abs(button.top - pass.top) <= EPSILON)
        .map((button) => pass.left - button.left)
        .filter((distance) => distance > EPSILON);
    if (strides.length === 0) {
        return;
    }
    expectColumns(
        decisionBand.buttons,
        { anchor: pass.left, stride: Math.min(...strides) },
        report,
    );
}

function expectColumns(
    buttons: readonly Box[],
    { anchor, stride }: Readonly<Record<"anchor" | "stride", number>>,
    report: PageReport,
): void {
    for (const button of buttons) {
        const distance = anchor - button.left;
        const column = Math.round(distance / stride);
        report.expect(
            Math.abs(distance - column * stride) <= EPSILON,
            `call button outside its column: ${describeBox(button)}`,
        );
    }
}

/**
 * A decision's controls on a landscape board: its buttons and timer on the board and the screen and clear of the tiles,
 * the play switches, the toggles' stick icons, and where the controls and the toggle stand, for the checks across pages.
 */
async function checkBoard({ board, page, report, screen, viewport }: BoardRun): Promise<void> {
    if (!viewport.supported) {
        return;
    }
    checkSwitches(board, screen, report);
    checkFuritenMark(board, report);
    TOGGLE_PLACES.keep(report, board.toggle);
    if (board.timer !== null) {
        const timerPlace = board.family === "phone" ? footCentre(board.timer) : board.timer;
        CONTROL_PLACES.keep(report, [...(board.decisionBand?.buttons ?? []), timerPlace]);
    }
    checkActions(board, screen, report);
    checkCallColumns(board, report);
    const tile = board.localTiles.at(12);
    if (board.family === "desktop" && board.pass !== null && tile !== undefined) {
        const passEnd = board.pass.left + board.pass.width;
        const offset = passEnd - (tile.left + tile.width);
        report.expect(
            Math.abs(offset) <= EPSILON,
            `Pass ends ${offset.toFixed(1)}px from the thirteenth tile’s right edge`,
        );
        const pastPass = (board.decisionBand?.buttons ?? []).filter(
            (button) => button.left + button.width > passEnd + EPSILON,
        );
        report.expect(
            pastPass.length === 0,
            `decision button(s) past Pass's right edge: ${pastPass.map(describeBox).join(", ")}`,
        );
        if (board.timerDigits !== null) {
            report.expect(
                board.timerDigits.left >= passEnd + 4 - EPSILON,
                "the countdown crowds the aligned Pass button",
            );
        }
    }
    checkToggles(await measureToggles(page), report);
}

function checkResults(results: readonly TaskResult[]): readonly string[] {
    return [...checkControlPlaces(results), ...checkTogglePlaces(results)];
}

/** The live board's decisions: the stories at each checkpoint of the generated seat transcripts, and the live route. */
export const decisionsSurface: Surface = {
    checkBoard,
    checkResults,
    pages: PAGES,
};
