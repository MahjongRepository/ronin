import { type Page } from "playwright";

import {
    type BoardMeasure,
    DECISIONS_COVER_SEAT,
    northsOf,
    northsUnderDecisions,
    ownRiverUnderDecisions,
    rightStripTiles,
} from "../board-measure.ts";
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
import {
    type BoardRun,
    PageRecord,
    type PageReport,
    type Surface,
    type TaskResult,
} from "../model.ts";
import { VIEWPORTS } from "../viewports.ts";
import { PAGES } from "./decisions-pages.ts";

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
    const mayStandBy = [
        ...ownRiverUnderDecisions(board),
        ...rightStripTiles(board),
        ...northsUnderDecisions(board),
        ...northsOf(board, DECISIONS_COVER_SEAT),
    ];
    const tiles = [...board.otherTiles, ...board.localTiles].filter(
        (tile) => !mayStandBy.some((allowed) => sameBox(allowed, tile)),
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

/** The columns each form of the play switches the geometry emits stands their shown switches in, a row at a time. */
const SWITCH_COLUMNS: Readonly<Record<string, number>> = {
    block: 2,
    letters: 1,
    "short-block": 2,
    "short-letters": 1,
    "wide-block": 3,
};

/**
 * The play switches sit wholly on the board and the screen, each large enough to tap, clear of every tile by the gap
 * a decision control keeps and off every decision control and the timer, and each shows the state it announces apart
 * from colour (its lamp drawn only while on) and by its fill.
 */
function checkSwitches(board: BoardMeasure, screen: Box, report: PageReport): void {
    const { switches } = board;
    if (switches.length === 0) {
        return;
    }
    const boxes = switches.map((control) => control.box);
    const columns = new Set(boxes.map((box) => Math.round(box.left)));
    const rows = new Set(boxes.map((box) => Math.round(box.top)));
    const formColumns = SWITCH_COLUMNS[board.switchesForm] ?? Number.NaN;
    report.expect(
        columns.size === Math.min(formColumns, boxes.length) &&
            rows.size === Math.ceil(boxes.length / formColumns),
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
        (control) => control.lit !== control.checked || control.filled !== control.checked,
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

/** A box's foot's centre, as a box of no size: a phone's timer backing grows up and out from it around what it shows. */
function footCentre(box: Box): Box {
    return {
        height: 0,
        left: box.left + box.width / 2,
        top: box.top + box.height,
        width: 0,
    };
}

/**
 * A decision's controls and timer stand where they stood while it was open once it has run out
 * (`CONTROL_FAMILIES`), at each viewport.
 */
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
