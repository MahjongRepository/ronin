import { type MountedView } from "@ronin/shared/router";
import { type TileFace } from "@ronin/shared/tile-faces";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { settled } from "@/__tests__/test-helpers";
import { mountHandAnalysisView } from "@/hand-analysis";
import { t } from "@/i18n";

const KOKUSHI_DRAWN_FIVE = "19m19p19s1234567z5m";
const RED_AND_PLAIN_FIVE = "19m19p19s123456z50m";
const ORPHANS: readonly TileFace[] = [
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

type Answer = (body: unknown, status?: number) => Promise<void>;

let host = document.createElement("main");
let view: MountedView | null = null;
let asked: string[] = [];
let answers: Answer[] = [];

function analysisFetch(path: string): Promise<Response> {
    if (!path.startsWith("/api/hand-analysis?")) {
        return Promise.resolve(new Response("<svg><symbol id='tile-1m'/></svg>"));
    }
    asked.push(path.slice(path.indexOf("?")));
    return new Promise((resolve) => {
        answers.push((body, status = 200) => {
            resolve(Response.json(body, { status }));
            return settled();
        });
    });
}

beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(analysisFetch));
    host = document.createElement("main");
    document.body.append(host);
});

afterEach(() => {
    view?.unmount();
    view = null;
    asked = [];
    answers = [];
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    history.replaceState(null, "", "/");
});

function open(search: string): void {
    history.replaceState(null, "", `/tools/analysis${search}`);
    view = mountHandAnalysisView(host, new URL(window.location.href));
}

function row(discard: TileFace, shanten: number, improving: readonly TileFace[]): object {
    return {
        discard,
        improving: improving.map((tile) => ({ left: 3, tile })),
        kinds: improving.length,
        shanten,
        tiles: improving.length * 3,
    };
}

function analysisOf(hand: readonly TileFace[], discards: readonly object[]): object {
    const efficiency = { discards, shanten: 0 };
    return { all: efficiency, hand, regular: efficiency };
}

const KOKUSHI = analysisOf([...ORPHANS, "5m"], [row("5m", 0, ORPHANS), row("1m", 1, ["1m"])]);
const PAIR = analysisOf(["1z", "1z"], [row("1z", 0, ["1z"])]);

function shownRows(): string[] {
    return [...host.querySelectorAll(".analysis-row")].map((element) => {
        const discard = element.querySelector(".analysis-discard svg")?.getAttribute("aria-label");
        const kinds = element.querySelector(".analysis-kinds")?.textContent;
        const tiles = element.querySelector(".analysis-ukeire")?.textContent;
        return `${String(discard)} ${String(kinds)}/${String(tiles)}`;
    });
}

function pressTile(area: string, name: string): void {
    const tile = [...host.querySelectorAll(`${area} button`)].find(
        (button) => button.querySelector("svg")?.getAttribute("aria-label") === name,
    );
    tile?.dispatchEvent(new MouseEvent("click"));
}

function submitHand(notation: string): void {
    const input = host.querySelector("input");
    if (input !== null) {
        input.value = notation;
        input.dispatchEvent(new Event("input"));
    }
    host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
}

function address(): string {
    return window.location.pathname + window.location.search;
}

describe("mountHandAnalysisView", () => {
    it("shows the address's hand with its best discards, the worse ones folded, and adds no history entry", async () => {
        open(`?q=${KOKUSHI_DRAWN_FIVE}`);
        const entries = history.length;
        await answers[0]?.(KOKUSHI);

        expect(asked).toEqual([`?q=${KOKUSHI_DRAWN_FIVE}`]);
        expect(shownRows()).toEqual(["5-man 13/39"]);
        expect(host.querySelector("details")?.open).toBe(false);
        expect(history.length).toBe(entries);
    });

    it("shows a 13-tile hand's draws", async () => {
        open("?q=1z");
        const draws = { improving: [{ left: 3, tile: "1z" }], kinds: 1, shanten: 0, tiles: 3 };
        await answers[0]?.({ all: draws, hand: ["1z"], regular: draws });
        pressTile(".analysis-improving", "east wind");

        expect(asked).toEqual(["?q=1z", "?q=1z1z"]);
    });

    it("says why a hand is refused, says the analysis is unavailable on any other failure, and keeps the address", async () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
        open("?q=11z");
        await answers[0]?.(PAIR);

        submitHand("5x");
        await answers[1]?.({ error: "invalid_notation" }, 400);
        expect(host.querySelector("[role=alert]")?.textContent.trim()).toBe(
            t("analysis.error.invalid_notation"),
        );
        expect(shownRows()).toEqual([]);
        expect(report).not.toHaveBeenCalled();

        submitHand("11z");
        await answers[2]?.({ error: "bad_gateway" }, 502);
        expect(host.querySelector("[role=alert]")?.textContent.trim()).toBe(
            t("analysis.error.unavailable"),
        );
        expect(address()).toBe("/tools/analysis?q=11z");
    });

    it("drops an older answer that arrives after a newer one", async () => {
        open("?q=1z");
        submitHand("19m19p19s 1234567z5m");
        submitHand("1 1z");
        await answers[2]?.(PAIR);
        await answers[1]?.(KOKUSHI);

        expect(shownRows()).toEqual(["east wind 1/3"]);
        expect(address()).toBe("/tools/analysis?q=11z");
    });

    it("opens the worse group on the replay's discard, in the red face its press removes", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0);
        open(`?q=${RED_AND_PLAIN_FIVE}&d=0m`);
        await answers[0]?.(
            analysisOf(
                [...ORPHANS.slice(0, -1), "5m", "0m"],
                [row("6z", 1, ["7z"]), row("5m", 2, ["7z"])],
            ),
        );

        expect(shownRows()).toEqual(["green dragon 1/3", "red 5-man 1/3"]);
        expect(host.querySelectorAll(".analysis-worse .analysis-yours")).toHaveLength(1);

        pressTile(".analysis-discard", "red 5-man");
        await answers[1]?.(KOKUSHI);

        expect(address()).toBe("/tools/analysis?q=159m19p19s123456z1m");
        expect(host.querySelector(".analysis-yours")).toBeNull();
    });

    it("keeps a sanma hand's mode and draws none of the tiles sanma lacks", async () => {
        vi.spyOn(Math, "random").mockReturnValue(0.05);
        open("?q=11z&mode=sanma");
        await answers[0]?.(PAIR);

        pressTile(".analysis-hand", "east wind");
        await answers[1]?.(PAIR);
        expect(address()).toBe("/tools/analysis?q=1z9m&mode=sanma");

        host.querySelector<HTMLButtonElement>(".analysis-random")?.click();
        expect(asked[2]).toMatch(/&mode=sanma$/u);
        expect(asked[2]).not.toMatch(/[02-8]\d*m/u);
    });

    it("draws an improving tile after its row's discard", async () => {
        open(`?q=${KOKUSHI_DRAWN_FIVE}`);
        await answers[0]?.(KOKUSHI);

        pressTile(".analysis-improving", "1-man");
        await answers[1]?.(PAIR);

        expect(address()).toBe("/tools/analysis?q=19m19p19s1234567z1m");
    });

    it("shows uke ire 2 per improving tile at 1-shanten and summed further away, without asking again", async () => {
        open(`?q=${KOKUSHI_DRAWN_FIVE}`);
        await answers[0]?.({
            all: { discards: [{ ...row("1z", 1, ["2z", "3z"]), second_step: 33 }], shanten: 1 },
            hand: [...ORPHANS, "5m"],
            regular: {
                discards: [{ ...row("1z", 2, ["2z", "3z"]), second_step: 120 }],
                shanten: 2,
            },
        });
        expect(host.querySelector(".analysis-ukeire2")?.textContent).toBe("5.5");

        host.querySelector<HTMLButtonElement>('[name="onlyRegular"]')?.click();

        expect(host.querySelector(".analysis-ukeire2")?.textContent).toBe("120");
        expect(asked).toHaveLength(1);
    });

    it("deals a random hand for an address without one, and shows an earlier address's hand in place", async () => {
        open("");
        const entries = history.length;
        const dealt = address();
        expect(dealt).toBe(`/tools/analysis${String(asked[0])}`);
        expect(dealt).toMatch(/\?q=[\dmpsz]{15,}$/u);
        expect(history.length).toBe(entries);
        await answers[0]?.(KOKUSHI);

        view?.update?.(new URL("https://ronin.test/tools/analysis?q=11z"));
        expect(shownRows()).toEqual(["5-man 13/39"]);
        await answers[1]?.(PAIR);

        expect(shownRows()).toEqual(["east wind 1/3"]);
        expect(host.querySelector("input")?.value).toBe("11z");
    });
});
