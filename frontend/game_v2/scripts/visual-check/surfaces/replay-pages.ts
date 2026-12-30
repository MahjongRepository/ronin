import { type Page } from "playwright";

import { BOARD_VISIBLE, expectAnnounced, expectTexts } from "../cases.ts";
import { type BoardCase, GAME_ID, type PageCase, SELECTOR_TIMEOUT_MS } from "../model.ts";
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

const REPLAY_MAX_STEPS = 300;
const REPLAY_LOCAL_MELDS = 2;
const FOUR_KANS_STEP = 13;
const FOUR_KANS_MELDS = 4;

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
 * A replay page story still loading: the page loader stays up over it (drawn by its pseudo-elements, so an element of
 * no height that only its display hides), its status reading its own words, shown under the loader's line (`shown`)
 * or told to assistive tech alone (`announced`).
 */
function replayLoadingCase(
    story: string,
    {
        announced = {},
        shown = {},
    }: Partial<Record<"announced" | "shown", Readonly<Record<string, string>>>>,
): PageCase {
    return {
        async check({ measure, page, report }) {
            await expectTexts(page, shown);
            await expectAnnounced(page, announced);
            const loaderShown = await page
                .locator("#page-loader")
                .evaluate((loader) => getComputedStyle(loader).display !== "none");
            report.expect(loaderShown, "the page loader gave way before the replay loaded");
            return `page ${measure.scrollWidth}x${measure.scrollHeight}`;
        },
        kind: "own",
        name: `replay-${story.replaceAll("_", "-")}`,
        path: `/play/storybook/replay?state=${story}`,
        required: {
            attached: ["#page-loader", ...Object.keys(announced)],
            visible: Object.keys(shown),
        },
    };
}

/**
 * A replay page story that shows why the replay cannot be shown: its screen must read the words of its own state, its
 * retry offered exactly where one may help.
 */
function replayStateCase(
    story: string,
    texts: Readonly<Record<string, string>>,
    retry: boolean,
): PageCase {
    return {
        async check({ measure, page, report }) {
            await expectTexts(page, texts);
            const offered = (await page.getByRole("button", { name: "Try again" }).count()) > 0;
            report.expect(
                offered === retry,
                retry ? "the failure screen offers no retry" : "the failure screen offers a retry",
            );
            return `page ${measure.scrollWidth}x${measure.scrollHeight}`;
        },
        kind: "own",
        name: `replay-${story.replaceAll("_", "-")}`,
        path: `/play/storybook/replay?state=${story}`,
        required: {
            visible: [".replay-state--failed .replay-state__links a", ...Object.keys(texts)],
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
    await page
        .locator(".settings-tabs")
        .getByRole("button", { exact: true, name: "Board" })
        .click();
    await page
        .getByRole("switch", { checked: from, name: /Dora indicators in the compass/u })
        .click();
    await page
        .getByRole("switch", { checked: !from, name: /Dora indicators in the compass/u })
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
export const PAGES: readonly PageCase[] = [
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
        required: { visible: [".page-rotate .rotate-panel__leave"] },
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
        requiredConsoleError: "The replay is damaged: Record 31:",
    },
    { ...replayCase("double_ron", [".round-end-result__next"]), at: [FLOOR, SHORT_TABLET] },
    {
        ...replayCase("result_hidden", [".round-end-result__settle"]),
        prepare: expectHandsHidden,
    },
    replayCase("game_end", [".seating__result--positive"]),
    {
        async check({ page }) {
            await page.locator(".leave-button").click({ timeout: SELECTOR_TIMEOUT_MS });
            await page.locator(".leave-confirm__stay").click({ timeout: SELECTOR_TIMEOUT_MS });
            await page.waitForSelector(".leave-confirm", { state: "detached" });
            return "the countdown's leave button asks";
        },
        kind: "own",
        name: "replay-observe-countdown",
        path: "/play/storybook/replay?state=observe_countdown",
        required: { visible: [".leave-button", ".seating__actions--observe"] },
    },
    replayLoadingCase("loading", { announced: { "#replay-loading": "Loading the replay…" } }),
    replayLoadingCase("waiting", {
        shown: { "#replay-loading": "Waiting for the replay to be saved…" },
    }),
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
