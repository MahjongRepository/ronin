import { afterEach, describe, expect, it } from "vitest";

import {
    type AnalysisFace,
    type DiscardEfficiency,
    type HandAnalysis,
    type HandAnalysisFetch,
} from "@/shared/api";
import { type GameMode, SANMA } from "@/shared/game-mode";
import { t } from "@/shared/i18n";
import { mountHandAnalysis } from "@/views/hand-analysis";

const KOKUSHI_DRAWN_FIVE = "19m19p19s1234567z5m";
const RED_AND_PLAIN_FIVE = "19m19p19s123456z50m";
const KOKUSHI_FACES: readonly AnalysisFace[] = [
    "1m",
    "9m",
    "1p",
    "9p",
    "1s",
    "9s",
    "1z",
    "2z",
    "3z",
    "4z",
    "5z",
    "6z",
    "7z",
];

interface PendingLoad {
    readonly mode: GameMode;
    readonly notation: string;
    readonly signal: AbortSignal;
    readonly resolve: (fetched: HandAnalysisFetch) => void;
    readonly reject: (error: unknown) => void;
}

interface MountedPage {
    readonly host: HTMLElement;
    readonly loads: PendingLoad[];
    readonly pushed: string[];
    readonly replaced: string[];
    readonly dispose: () => void;
}

const mounted: MountedPage[] = [];

afterEach(() => {
    document.documentElement.lang = "en";
    for (const page of mounted.splice(0)) {
        page.dispose();
        page.host.remove();
    }
});

function mountPage(search: string, random: () => number = Math.random): MountedPage {
    const host = document.createElement("div");
    document.body.append(host);
    const loads: PendingLoad[] = [];
    const pushed: string[] = [];
    const replaced: string[] = [];
    const dispose = mountHandAnalysis(host, new URL(`https://ronin.test/play/analysis${search}`), {
        loadAnalysis: ({ mode, notation }, signal) =>
            new Promise((resolve, reject) =>
                loads.push({ mode, notation, reject, resolve, signal }),
            ),
        pushUrl: (path) => pushed.push(path),
        random,
        replaceUrl: (path) => replaced.push(path),
    });
    const page = { dispose, host, loads, pushed, replaced };
    mounted.push(page);
    return page;
}

const TWO_PIN_ID = 40;
const RED_FIVE_MAN_ID = 16;
const FIRST_DEALT_POSITION = 0;
const FOURTEENTH_DEALT_POSITION = 13;
const KEEPS_EVERY_TILE_IN_PLACE = 0.999;

function shuffleSwapping(swaps: ReadonlyMap<number, number>): () => number {
    let shuffledPosition = 136;
    return () => {
        shuffledPosition -= 1;
        const target = swaps.get(shuffledPosition);
        return target === undefined
            ? KEEPS_EVERY_TILE_IN_PLACE
            : (target + 0.5) / (shuffledPosition + 1);
    };
}

function shuffleDealingTwoPinFirstAndRedFiveManFourteenth(): () => number {
    return shuffleSwapping(
        new Map([
            [TWO_PIN_ID, FIRST_DEALT_POSITION],
            [RED_FIVE_MAN_ID, FOURTEENTH_DEALT_POSITION],
        ]),
    );
}

function settle(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

async function answer(page: MountedPage, index: number, fetched: HandAnalysisFetch): Promise<void> {
    page.loads[index].resolve(fetched);
    await settle();
}

function row(
    discard: AnalysisFace,
    shanten: number,
    improving: readonly AnalysisFace[],
): DiscardEfficiency {
    return {
        discard,
        improving: improving.map((tile) => ({ left: 3, tile })),
        kinds: improving.length,
        shanten,
        tiles: improving.length * 3,
    };
}

function discardsAnalysis(
    hand: readonly AnalysisFace[],
    discards: readonly DiscardEfficiency[],
): HandAnalysis {
    const mode = {
        discards: [...discards],
        kind: "discards" as const,
        shanten: discards[0].shanten,
    };
    return { all: mode, hand: [...hand], regular: mode };
}

const KOKUSHI_ANALYSIS = discardsAnalysis(
    [...KOKUSHI_FACES, "5m"],
    [row("5m", 0, KOKUSHI_FACES), row("1m", 1, ["1m"])],
);

const PAIR_ANALYSIS = discardsAnalysis(["1z", "1z"], [row("1z", 0, ["1z"])]);

const KOKUSHI_WITH_REGULAR_ROWS: HandAnalysis = {
    ...KOKUSHI_ANALYSIS,
    regular: {
        discards: [row("1z", 7, ["2m", "3m"]), row("5m", 8, ["1m"])],
        kind: "discards",
        shanten: 7,
    },
};

function submit(page: MountedPage, notation: string): void {
    const input = page.host.querySelector<HTMLInputElement>(".analysis-form__input");
    const form = page.host.querySelector("form");
    if (input === null || form === null) {
        throw new Error("The page shows no hand form");
    }
    input.value = notation;
    input.dispatchEvent(new Event("input"));
    form.dispatchEvent(new Event("submit", { cancelable: true }));
}

function shownRows(page: MountedPage): string[] {
    return [...page.host.querySelectorAll(".analysis-row")].map((element) => {
        const discard = element
            .querySelector(".analysis-row__discard svg")
            ?.getAttribute("aria-label");
        const kinds = element.querySelector(".analysis-row__kinds")?.textContent;
        const tiles = element.querySelector(".analysis-row__tiles")?.textContent;
        return `${discard} ${kinds}/${tiles}`;
    });
}

function textAt(page: MountedPage, selector: string): string | undefined {
    return page.host.querySelector(selector)?.textContent ?? undefined;
}

function press(page: MountedPage, selector: string, tileName: string): void {
    const button = [...page.host.querySelectorAll<HTMLButtonElement>(selector)].find(
        (element) => element.querySelector("svg")?.getAttribute("aria-label") === tileName,
    );
    if (button === undefined) {
        throw new Error(`The page shows no ${tileName} button at ${selector}`);
    }
    button.click();
}

function shownHand(page: MountedPage): string[] {
    return [...page.host.querySelectorAll(".analysis-hand .tile > svg")].map(
        (tile) => tile.getAttribute("aria-label") ?? "",
    );
}

describe("mountHandAnalysis - loading and address", () => {
    it("calculates the URL's hand without pushing it and shows the best discard first, the worse group collapsed", async () => {
        const page = mountPage(`?q=${KOKUSHI_DRAWN_FIVE}`);
        await answer(page, 0, { analysis: KOKUSHI_ANALYSIS, ok: true });

        expect(page.loads.map(({ notation }) => notation)).toEqual([KOKUSHI_DRAWN_FIVE]);
        expect(shownRows(page)).toEqual(["5-man 13/39"]);
        expect(page.host.querySelector(".analysis-group__title")?.textContent).toBe(
            t("analysis.tenpai"),
        );
        expect(page.host.querySelector(".analysis-group--worse")).not.toBeNull();
        expect(page.pushed).toEqual([]);
    });

    it("shows the notation refusal's message and no rows", async () => {
        const page = mountPage(`?q=${KOKUSHI_DRAWN_FIVE}`);
        await answer(page, 0, { analysis: KOKUSHI_ANALYSIS, ok: true });

        submit(page, "5x");
        await answer(page, 1, { error: "invalid_notation", ok: false, status: 400 });

        expect(page.host.querySelector(".analysis-error")?.textContent).toBe(
            t("analysis.error.invalid_notation"),
        );
        expect(shownRows(page)).toEqual([]);
        expect(page.pushed).toEqual([]);
    });

    it("says the analysis is unavailable when the request fails", async () => {
        const page = mountPage(`?q=${KOKUSHI_DRAWN_FIVE}`);
        page.loads[0].reject(new TypeError("Failed to fetch"));
        await settle();

        expect(page.host.querySelector(".analysis-error")?.textContent).toBe(
            t("analysis.error.unavailable"),
        );
    });

    it("ignores an older answer that arrives after a newer one: neither its rows nor its URL are committed", async () => {
        const page = mountPage("?q=1z");
        submit(page, "19m19p19s 1234567z5m");
        submit(page, "11z");
        await answer(page, 2, { analysis: PAIR_ANALYSIS, ok: true });
        await answer(page, 1, { analysis: KOKUSHI_ANALYSIS, ok: true });

        expect(page.loads.map(({ notation, signal }) => [notation, signal.aborted])).toEqual([
            ["1z", true],
            [KOKUSHI_DRAWN_FIVE, true],
            ["11z", false],
        ]);
        expect(shownRows(page)).toEqual(["east wind 1/3"]);
        expect(page.pushed).toEqual(["/play/analysis?q=11z"]);
    });

    it("renders the earlier hand when back remounts the page with its URL", async () => {
        const later = mountPage("?q=11z");
        await answer(later, 0, { analysis: PAIR_ANALYSIS, ok: true });
        later.dispose();

        const earlier = mountPage(`?q=${KOKUSHI_DRAWN_FIVE}`);
        await answer(earlier, 0, { analysis: KOKUSHI_ANALYSIS, ok: true });

        expect(shownHand(earlier)).toHaveLength(14);
        expect(shownHand(earlier).at(-1)).toBe("5-man");
        expect(earlier.host.querySelector<HTMLInputElement>(".analysis-form__input")?.value).toBe(
            KOKUSHI_DRAWN_FIVE,
        );
        expect(earlier.pushed).toEqual([]);
    });

    it("shows the cleaned hand in the input and pushes nothing when the shown hand is resubmitted with spaces", async () => {
        const page = mountPage("?q=11z");
        await answer(page, 0, { analysis: PAIR_ANALYSIS, ok: true });

        submit(page, "1 1z");
        await answer(page, 1, { analysis: PAIR_ANALYSIS, ok: true });

        expect(page.loads.map(({ notation }) => notation)).toEqual(["11z", "11z"]);
        expect(page.host.querySelector<HTMLInputElement>(".analysis-form__input")?.value).toBe(
            "11z",
        );
        expect(page.pushed).toEqual([]);
    });

    it("marks the replay's discard in the worse group, opened with the red face its click removes, and drops the mark on resubmitting the hand", async () => {
        const page = mountPage(`?q=${RED_AND_PLAIN_FIVE}&d=0m`, () => 0);
        await answer(page, 0, {
            analysis: discardsAnalysis(
                [...KOKUSHI_FACES.slice(0, -1), "5m", "0m"],
                [row("6z", 1, ["7z"]), row("5m", 2, ["7z"])],
            ),
            ok: true,
        });

        expect(
            page.host.querySelector(".analysis-group--worse .analysis-row__yours")?.textContent,
        ).toBe(t("analysis.your_discard"));
        expect(shownRows(page)).toEqual(["green dragon 1/3", "red 5-man 1/3"]);

        press(page, ".analysis-row__discard button", "red 5-man");
        submit(page, RED_AND_PLAIN_FIVE);
        await answer(page, 2, { analysis: KOKUSHI_ANALYSIS, ok: true });

        expect(page.loads.map(({ notation }) => notation)).toEqual([
            RED_AND_PLAIN_FIVE,
            "159m19p19s123456z1m",
            RED_AND_PLAIN_FIVE,
        ]);
        expect(page.pushed).toEqual([`/play/analysis?q=${RED_AND_PLAIN_FIVE}`]);
        expect(page.host.querySelector(".analysis-row__yours")).toBeNull();
    });
});

describe("mountHandAnalysis - options and clicks", () => {
    it("keeps a sanma hand's mode in every request and address, and draws none of the tiles sanma lacks", async () => {
        const page = mountPage("?q=11z&mode=sanma", () => 0.05);
        await answer(page, 0, { analysis: PAIR_ANALYSIS, ok: true });

        press(page, ".analysis-hand button", "east wind");
        await answer(page, 1, { analysis: PAIR_ANALYSIS, ok: true });
        page.host.querySelector<HTMLButtonElement>(".analysis-form__random")?.click();
        await answer(page, 2, { analysis: PAIR_ANALYSIS, ok: true });

        expect(page.loads.map(({ mode }) => mode)).toEqual([SANMA, SANMA, SANMA]);
        const [, drawn, random] = page.loads.map(({ notation }) => notation);
        expect(drawn).toBe("1z9m");
        expect(random).not.toMatch(/[02-8]\d*m/u);
        expect(page.pushed).toEqual([
            `/play/analysis?q=${drawn}&mode=sanma`,
            `/play/analysis?q=${random}&mode=sanma`,
        ]);
    });

    it("swaps the rows for the regular mode's on Only regular without loading again, opening the worse group the marked discard falls to", async () => {
        const page = mountPage(`?q=${KOKUSHI_DRAWN_FIVE}&d=5m`);
        await answer(page, 0, { analysis: KOKUSHI_WITH_REGULAR_ROWS, ok: true });

        const onlyRegular = page.host.querySelector<HTMLInputElement>('input[name="onlyRegular"]');
        onlyRegular?.click();

        expect(shownRows(page)).toEqual(["east wind 2/6", "5-man 1/3"]);
        expect(page.loads).toHaveLength(1);
    });

    it("loads the hand without a clicked hand tile plus a draw from the tiles it leaves, and pushes it once it is shown", async () => {
        const page = mountPage(`?q=${KOKUSHI_DRAWN_FIVE}`, () => 0.999);
        await answer(page, 0, { analysis: KOKUSHI_ANALYSIS, ok: true });

        press(page, ".analysis-hand button", "5-man");
        expect(page.pushed).toEqual([]);
        await answer(page, 1, { analysis: PAIR_ANALYSIS, ok: true });

        expect(page.loads.map(({ notation }) => notation)).toEqual([
            KOKUSHI_DRAWN_FIVE,
            "19m19p19s1234567z7z",
        ]);
        expect(page.pushed).toEqual(["/play/analysis?q=19m19p19s1234567z7z"]);
    });

    it("draws a row's improving tile after that row's discard", async () => {
        const page = mountPage(`?q=${KOKUSHI_DRAWN_FIVE}`);
        await answer(page, 0, { analysis: KOKUSHI_ANALYSIS, ok: true });

        press(page, ".analysis-row__improving button", "1-man");
        await answer(page, 1, { analysis: PAIR_ANALYSIS, ok: true });

        expect(page.pushed).toEqual(["/play/analysis?q=19m19p19s1234567z1m"]);
    });

    it("shows uke ire 2 with its explanation, per improving tile under a 1-shanten row and summed under a 2-shanten one", async () => {
        const page = mountPage(`?q=${KOKUSHI_DRAWN_FIVE}`);
        await answer(page, 0, {
            analysis: {
                ...KOKUSHI_ANALYSIS,
                all: {
                    discards: [{ ...row("1z", 1, ["2z", "3z"]), second_step: 33 }],
                    kind: "discards",
                    shanten: 1,
                },
                regular: {
                    discards: [{ ...row("1z", 2, ["2z", "3z"]), second_step: 120 }],
                    kind: "discards",
                    shanten: 2,
                },
            },
            ok: true,
        });

        expect(textAt(page, ".analysis-row__second-step")).toBe("5.5");
        const hints = [...page.host.querySelectorAll(".analysis-header__hint")].map((hint) => [
            hint.textContent,
            hint.getAttribute("title"),
        ]);
        expect(hints).toEqual([
            [t("analysis.ukeire"), t("analysis.ukeire_hint")],
            [t("analysis.ukeire2"), t("analysis.ukeire2_hint")],
        ]);

        page.host.querySelector<HTMLInputElement>('input[name="onlyRegular"]')?.click();

        expect(textAt(page, ".analysis-row__second-step")).toBe("120");
    });

    it("switches the page's language from its language links and redraws it in that language", () => {
        const page = mountPage("?q=11z");

        const japanese = page.host.querySelector<HTMLButtonElement>(
            '.analysis-page__languages button[lang="ja"]',
        );
        japanese?.click();

        expect(document.documentElement.lang).toBe("ja");
        expect(textAt(page, ".analysis-page__title")).toBe("牌効率");
        expect(japanese?.getAttribute("aria-current")).toBe("true");
    });

    it("deals a random hand from the shuffle, the first 13 sorted and the 14th apart", async () => {
        const page = mountPage("?q=11z", shuffleDealingTwoPinFirstAndRedFiveManFourteenth());

        page.host.querySelector<HTMLButtonElement>(".analysis-form__random")?.click();
        await answer(page, 1, { analysis: PAIR_ANALYSIS, ok: true });

        expect(page.loads.map(({ notation }) => notation)).toEqual(["11z", "111222233334m2p0m"]);
        expect(page.pushed).toEqual(["/play/analysis?q=111222233334m2p0m"]);
    });

    it("opens a random hand in place of the empty address, replacing the address instead of pushing it", async () => {
        const page = mountPage("", shuffleDealingTwoPinFirstAndRedFiveManFourteenth());
        await answer(page, 0, { analysis: PAIR_ANALYSIS, ok: true });

        expect(page.loads.map(({ notation }) => notation)).toEqual(["111222233334m2p0m"]);
        expect(page.host.querySelector<HTMLInputElement>(".analysis-form__input")?.value).toBe(
            "111222233334m2p0m",
        );
        expect(page.replaced).toEqual(["/play/analysis?q=111222233334m2p0m"]);
        expect(page.pushed).toEqual([]);
    });
});
