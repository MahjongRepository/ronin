import { type Page } from "playwright";

import { EPSILON, contains, describeBox } from "../boxes.ts";
import { ACTION, BOARD_VISIBLE, SHOWN_RESULT_COUNTDOWN, decisionCase } from "../cases.ts";
import {
    GAME_ID,
    type LiveCheckpoint,
    type PageCase,
    type PageRun,
    SELECTOR_TIMEOUT_MS,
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
    WORST_CASES,
} from "../viewports.ts";

async function switchChecked(page: Page, name: string): Promise<boolean> {
    return (await page.getByRole("switch", { name }).getAttribute("aria-checked")) === "true";
}

/** Past the 200ms in which the board drops a mouse's press on a control that just came up (`NOTICE_MS`). */
const NEW_CONTROL_GUARD_MS = 300;

async function checkKanChoiceSizes(page: Page): Promise<void> {
    const kan = page.locator(`${ACTION}--kan`);
    await kan.waitFor();
    const button = await kan.boundingBox();
    await page.waitForTimeout(NEW_CONTROL_GUARD_MS);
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
    const autoWin = page.getByRole("switch", { name: "Auto win" });
    await autoWin.waitFor({ timeout: SELECTOR_TIMEOUT_MS });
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
export const PAGES: readonly PageCase[] = [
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
        ".board-waits--bottom .board-wait-label--furiten",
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
    {
        ...decisionCase("sanma_nuki_offer", [
            `${ACTION}[aria-label="Kita"]`,
            ".board-rack--bottom .tile",
        ]),
        at: [...BROWSER_PHONES, MID_DESKTOP],
        seats: 3,
    },
    {
        ...decisionCase("sanma_ron_prompt", [ACTION, ".board-rack--top .tile"]),
        at: [...BROWSER_PHONES, MID_DESKTOP],
        seats: 3,
    },
    {
        ...decisionCase("sanma_round_end", [".round-end-result__settle"]),
        at: [...BROWSER_PHONES, MID_DESKTOP],
        seats: 3,
    },
];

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
