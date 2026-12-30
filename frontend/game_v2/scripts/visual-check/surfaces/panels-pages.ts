import { type Page } from "playwright";

import {
    SHOWN_RESULT_COUNTDOWN,
    boardCase,
    decisionCase,
    expectAnnounced,
    expectTexts,
} from "../cases.ts";
import {
    type BoardCase,
    GAME_ID,
    type PageCase,
    type PageReport,
    type PageRun,
    SELECTOR_TIMEOUT_MS,
} from "../model.ts";
import { checkVisible } from "../page-checks.ts";
import {
    FLOOR,
    LAPTOP_770,
    MID_DESKTOP,
    NOTCH_PHONE,
    SMALLEST_WINDOW,
    SMALL_WINDOWS,
    UPRIGHT_PHONE,
    WORST_CASES,
} from "../viewports.ts";

const RESULT_CONFIRM = ".round-end-result__confirm:not(.round-end-result__ghost)";
const RESULT_KEY_WAIT_MS = 600;

/** A round result over the board storybook's board, one of its result stories, at a page of it. */
function resultCase(result: string, query: string, extra: readonly string[]): BoardCase {
    return boardCase(
        `board-result-${result.replaceAll("_", "-")}`,
        `?overlay=round_end&result=${result}${query}`,
        [".board-overlay__panel", ...extra],
    );
}

/** A result story whose panel must read its family's heading and label, the state it proves. */
function resultStory(
    result: string,
    texts: Readonly<Record<string, string>>,
    extra: readonly string[] = [],
): PageCase {
    return {
        ...resultCase(result, "", [...Object.keys(texts), ...extra]),
        prepare: (page) => expectTexts(page, texts),
    };
}

/** What a rotate story shows: an element proving it, whether it counts seconds down, and the words it must read. */
interface RotateExpectation {
    readonly content: string;
    readonly countdown: boolean;
    /** Words it shows a player. */
    readonly texts?: Readonly<Record<string, string>>;
    /** Words only its live region holds, read out and never drawn. */
    readonly announced?: Readonly<Record<string, string>>;
}

/** A rotate panel story: the panel a portrait viewport shows in place of the live board, reading its own state's words. */
function rotateCase(
    state: string,
    { announced = {}, content, countdown, texts = {} }: RotateExpectation,
): PageCase {
    return {
        at: [UPRIGHT_PHONE],
        async check({ page, report }) {
            await expectTexts(page, texts);
            await expectAnnounced(page, announced);
            return checkRotatePanel(page, countdown, report);
        },
        kind: "own",
        name: `rotate-${state}`,
        path: `/play/storybook/rotate?state=${state}`,
        required: { visible: [".rotate-panel", content] },
    };
}

const SETTINGS = ".game__play .game-menu__panel";
const SETTINGS_TOGGLE = ".game__play .game-menu__toggle";

async function openSettings(page: Page): Promise<void> {
    await page.locator(SETTINGS_TOGGLE).click();
    await page.waitForSelector(SETTINGS, { timeout: SELECTOR_TIMEOUT_MS });
}

/**
 * The live game's settings, opened from the cog in the page's corner: the menu shows whole in the viewport, and
 * Escape closes it, giving the focus back to the cog. The board is checked before it opens, and the page is shot with
 * it opened again.
 */
async function checkSettings(
    { page, report }: PageRun,
    checkShownBoard: () => Promise<string>,
): Promise<string> {
    const summary = await checkShownBoard();
    await openSettings(page);
    const inView = await page.evaluate((panel) => {
        const shown = document.querySelector(panel)?.getBoundingClientRect();
        return (
            shown !== undefined &&
            shown.left >= 0 &&
            shown.top >= 0 &&
            shown.right <= window.innerWidth &&
            shown.bottom <= window.innerHeight
        );
    }, SETTINGS);
    report.expect(inView, "the settings menu leaves the viewport");
    await page.locator('.game__play [data-setting="sound"] [role="switch"]').focus();
    await page.keyboard.press("Escape");
    const closed = await page
        .waitForFunction((panel) => document.querySelector(panel) === null, SETTINGS, {
            timeout: SELECTOR_TIMEOUT_MS,
        })
        .then(() => true)
        .catch(() => false);
    report.expect(closed, "Escape did not close the settings menu");
    report.expect(
        await page.evaluate(
            (toggle) => document.activeElement?.matches(toggle) === true,
            SETTINGS_TOGGLE,
        ),
        "closing the settings did not give the focus back to the cog",
    );
    await openSettings(page);
    return summary;
}

/**
 * The panels' worst cases: the densest results (pao, a double ron's pager, a hand with its melds) and the game end
 * at the desktops and the notch phone too, a double ron's first page at the small windows, and every other panel
 * once, at the floor or, for the rotate panel, upright. A panel a kept one shows in a harsher form is left out (the
 * round end's reconnected copy, a head bump, an all-noten draw, the last result, a kick, the
 * leave question after a win, the rotate panel waiting or counting down).
 */
export const PAGES: readonly PageCase[] = [
    {
        at: [FLOOR, MID_DESKTOP],
        check: checkSettings,
        checkpoint: "turn",
        kind: "own",
        name: "game-settings",
        path: `/play/${GAME_ID}`,
        required: { visible: [SETTINGS_TOGGLE, ".game__play .hand-tile"] },
    },
    resultCase("yakuman", "", [".round-end-result__seal", ".round-end-result__yakuman-kanji"]),
    resultCase("triple_ron", "", [".round-end-result__from"]),
    boardCase("board-game-end-tied", "?overlay=game_end&end=tied", [".seating__placement"]),
    {
        ...resultCase("double_ron", "&page=1", [".round-end-result__prev"]),
        at: [FLOOR, MID_DESKTOP],
    },
    {
        ...boardCase(
            "board-result-max-indicators",
            "?overlay=round_end&result=double_ron&indicators=max",
            [
                ".board-overlay__panel",
                ".round-end-result__confirm",
                ".round-end-result__layer[aria-hidden='false'] .round-end-result__wall-row",
            ],
        ),
        at: [FLOOR, MID_DESKTOP],
    },
    {
        ...resultCase("sanbaiman", "", [".round-end-result__hand .meld"]),
        at: [FLOOR, MID_DESKTOP],
        contrast: true,
    },
    {
        ...resultCase("pao", "", [".round-end-result__note", ".round-end-result__score-tag"]),
        at: [...WORST_CASES, NOTCH_PHONE],
    },
    resultCase("exhaustive", "", [".round-end-result__tenpai .tile"]),
    resultStory("tsumo", {}, [".round-end-result__win-tile[aria-label='Tsumo']"]),
    resultStory(
        "ron",
        {
            ".round-end-result__limit": "Haneman",
            ".round-end-result__seat--loss .round-end-result__score-name": "Charlie",
        },
        [".round-end-result__win-tile[aria-label='Ron']"],
    ),
    resultStory("dealer", {
        ".round-end-result__limit": "Mangan",
        ".round-end-result__points": "12,000",
    }),
    resultStory("kazoe", { ".round-end-result__limit": "Yakuman" }),
    resultStory("chankan", {
        ".round-end-result__seat--loss .round-end-result__score-name": "Alice",
    }),
    resultStory(
        "nagashi",
        {
            ".round-end-result__limit": "Mangan",
            ".round-end-result__points": "8,000",
            ".round-end-result__yaku-name": "Nagashi Mangan",
        },
        [".round-end-result__seat--gain"],
    ),
    resultStory("kyuushu", {
        ".round-end-result__from": "declared by Alice",
        ".round-end-result__title": "Kyuushu Kyuuhai",
    }),
    resultStory("four_winds", {
        ".round-end-result__from": "Abortive draw",
        ".round-end-result__title": "Four winds",
    }),
    resultStory("four_riichi", {
        ".round-end-result__from": "Abortive draw",
        ".round-end-result__title": "Four riichi",
    }),
    resultStory("four_kans", {
        ".round-end-result__from": "Abortive draw",
        ".round-end-result__title": "Four kans",
    }),
    {
        ...boardCase("board-game-end", "?overlay=game_end", [
            ".seating__result--positive",
            ".seating__seat--viewer",
        ]),
        at: [...WORST_CASES, NOTCH_PHONE, LAPTOP_770, ...SMALL_WINDOWS],
    },
    {
        at: [FLOOR, MID_DESKTOP],
        kind: "board",
        name: "decisions-game-start",
        path: "/play/storybook/decisions?state=game_start",
        required: {
            visible: [
                ".seating__seat--viewer",
                ".seating__score",
                ".seating__countdown",
                ".nameplate:not(.nameplate--bottom)",
            ],
        },
    },
    {
        kind: "board",
        name: "decisions-game-start-waiting",
        path: "/play/storybook/decisions?state=game_start_waiting",
        required: {
            visible: [
                ".seating__seat--viewer",
                ".seating__confirm:disabled",
                ".nameplate:not(.nameplate--bottom)",
            ],
        },
    },
    {
        kind: "board",
        name: "decisions-game-resume",
        path: "/play/storybook/decisions?state=game_resume",
        required: {
            visible: [
                ".seating__seat--viewer",
                ".seating__score",
                ".seating__countdown",
                ".nameplate:not(.nameplate--bottom)",
            ],
        },
    },
    decisionCase("round_end", [".round-end-result__confirm", SHOWN_RESULT_COUNTDOWN]),
    {
        at: [MID_DESKTOP],
        check: checkResultKeys,
        kind: "own",
        name: "decisions-result-keys",
        path: "/play/storybook/decisions?state=round_end",
        required: { visible: [RESULT_CONFIRM] },
    },
    {
        ...decisionCase("double_ron_first", [".round-end-result__confirm", SHOWN_RESULT_COUNTDOWN]),
        at: [FLOOR, MID_DESKTOP, ...SMALL_WINDOWS],
    },
    {
        ...decisionCase("double_ron_last", [
            ".round-end-result__prev",
            ".round-end-result__confirm",
            SHOWN_RESULT_COUNTDOWN,
        ]),
    },
    decisionCase("waiting", [".round-end-result__waiting"]),
    decisionCase("game_end", [".seating__result--positive", ".seating__actions a[href]"]),
    {
        ...decisionCase("out_of_step_result", [
            ".round-end-result__confirm",
            ".round-end-result__wall-row .tile",
        ]),
        at: [FLOOR, SMALLEST_WINDOW],
    },
    decisionCase("out_of_step_game_end", [".seating__seats", ".seating__actions"]),
    decisionCase("leave_confirm", [".leave-confirm__leave", ".leave-confirm__stay"]),
    rotateCase("leave", { content: ".rotate-panel .leave-confirm__leave", countdown: false }),
    rotateCase("ended", { content: ".rotate-panel .failure-panel__reload", countdown: false }),
    rotateCase("expired", {
        announced: { ".rotate-panel__announce": "Time is up" },
        content: ".rotate-panel__decision--expired",
        countdown: false,
        texts: {
            ".rotate-panel__decision--expired":
                "The last discard awaits your decision, but time is up: the server makes the move.",
        },
    }),
    rotateCase("reconnecting", {
        content: ".rotate-panel .connection-status.status-disconnected",
        countdown: false,
        texts: { ".rotate-panel .connection-status": "Reconnecting" },
    }),
    rotateCase("result", {
        content: ".rotate-panel__seconds",
        countdown: true,
        texts: {
            ".rotate-panel__decision p":
                "The round's result awaits your OK. Its timer keeps running while this message is shown.",
            ".rotate-panel__seconds": "8",
        },
    }),
    rotateCase("tap_to_play", { content: ".rotate-panel__play", countdown: false }),
    rotateCase("untimed", {
        content: ".rotate-panel__decision",
        countdown: false,
        texts: {
            ".rotate-panel__decision p":
                "It is your turn. Play continues, and your timer keeps running while this message is shown.",
        },
    }),
];

async function checkResultKeys(
    { page, report }: PageRun,
    checkShownBoard: () => Promise<string>,
): Promise<string> {
    const summary = await checkShownBoard();
    for (const key of ["Enter", "Space"]) {
        await page.reload();
        const focused = await page
            .waitForSelector(`${RESULT_CONFIRM}:focus`, {
                state: "visible",
                timeout: SELECTOR_TIMEOUT_MS,
            })
            .then(() => true)
            .catch(() => false);
        report.expect(focused, "the result's OK never took the focus once its held panel showed");
        await page.waitForTimeout(RESULT_KEY_WAIT_MS);
        await page.keyboard.press(key);
        const sent = await page
            .waitForSelector(".decisions-storybook__sent", {
                state: "attached",
                timeout: SELECTOR_TIMEOUT_MS,
            })
            .then(() => true)
            .catch(() => false);
        report.expect(sent, `${key} on a shown round result did not confirm it`);
    }
    return summary;
}

async function checkRotatePanel(
    page: Page,
    countdown: boolean,
    report: PageReport,
): Promise<string> {
    const title = ".rotate-panel__title, .rotate-panel .failure-panel__title";
    const wayBack = [
        ".rotate-panel__leave:not([hidden])",
        ".rotate-panel .leave-confirm__leave",
        ".rotate-panel .failure-panel__leave",
    ].join(", ");
    await checkVisible(page, [title, wayBack], report);
    const seconds = page.locator(".rotate-panel__seconds");
    report.expect(
        (await seconds.count()) === (countdown ? 1 : 0),
        countdown ? "no countdown on the panel" : "a countdown on a panel with no decision",
    );
    return countdown ? `countdown ${await seconds.first().textContent()}` : "no countdown";
}
