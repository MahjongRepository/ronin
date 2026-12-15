import { afterEach, describe, expect, it, vi } from "vitest";

import { mountStatsView } from "@/stats";
import { type StatsTab, createStatsState, parseStats } from "@/stats/state";
import { renderStats } from "@/stats/ui";

const HANCHAN = {
    called: 6,
    called_deal_ins: 2,
    deal_in_points: 18_000,
    deal_ins: 3,
    dealer_rounds: 20,
    dealer_wins: 2,
    exhaustive_draws: 10,
    game_type: "hanchan",
    max_dealer_repeats: 2,
    places: [3, 2, 1, 2],
    riichi: 5,
    riichi_chased: 2,
    riichi_chasing: 1,
    riichi_deal_ins: 1,
    riichi_furiten: 1,
    riichi_multi_wait: 3,
    riichi_turns: 40,
    rounds: 80,
    score_delta: -4000,
    tenpai_at_draw: 4,
    tsumo: 1,
    win_han: 7,
    win_limits: { kazoe_yakuman: 1, mangan: 1, none: 1, yakuman: 1 },
    win_points: 26_000,
    win_turns: 45,
    wins_dama: 1,
    wins_open: 1,
    wins_riichi: 2,
    wins_uradora: 1,
    yaku: { "0": 1, "1": 1, "12": 2, "3": 1, "8": 1 },
};

const TONPUSEN_WITHOUT_WINS = {
    game_type: "tonpusen",
    places: [0, 1, 0, 0],
    rounds: 5,
};

function renderedCategory(index: number, tab: StatsTab): Element {
    const state = createStatsState(tab);
    state.categories = parseStats({ categories: [HANCHAN, TONPUSEN_WITHOUT_WINS] });
    const host = document.createElement("main");
    document.body.append(host);
    renderStats(host, state, vi.fn());
    const category = host.querySelectorAll(".stats-category")[index];
    if (category === undefined) {
        throw new Error("category not drawn");
    }
    return category;
}

function figures(category: Element): Map<string, string> {
    return new Map(
        [...category.querySelectorAll(".stats-row, .stats-bar-row")].map((row) => [
            row.querySelector("dt")?.textContent?.trim() ?? "",
            row.querySelector(".stats-value")?.textContent?.trim() ?? "",
        ]),
    );
}

function tabPanel(host: Element): Element {
    const panel = host.querySelector('[role="tabpanel"]');
    if (panel === null) {
        throw new Error("tab panel not drawn");
    }
    return panel;
}

function clickTab(host: Element, tab: StatsTab): void {
    host.querySelector<HTMLButtonElement>(`#stats-tab-${tab}`)?.click();
}

function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

async function mountedStats(path: string): Promise<HTMLElement> {
    vi.stubGlobal(
        "fetch",
        vi.fn((apiPath: string) =>
            Promise.resolve(
                Response.json(
                    apiPath === "/api/lobby/stats"
                        ? { categories: [HANCHAN] }
                        : { user: { character: 1, is_guest: false, username: "dev" } },
                ),
            ),
        ),
    );
    const host = document.createElement("main");
    document.body.append(host);
    mountStatsView(host, new URL(path, "http://localhost"));
    await settled();
    return host;
}

afterEach(() => {
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
});

describe("renderStats", () => {
    it("derives a length's place rates, averages and win shares from its counters", () => {
        const hanchan = renderedCategory(0, "overview");

        expect(hanchan.querySelector("h2")?.textContent).toBe("Hanchan");
        expect(
            ["1st", "Top-2 rate", "Avg place", "Win rate", "Draw rate", "Avg points per round"].map(
                (figure) => figures(hanchan).get(figure),
            ),
        ).toEqual(["37.5%", "62.5%", "2.25", "5.0%", "12.5%", "-50"]);
        expect(["Riichi", "Open hand", "Dama"].map((share) => figures(hanchan).get(share))).toEqual(
            ["50.0%", "25.0%", "25.0%"],
        );
        expect(
            ["Avg win points", "Avg han", "Hand balance per round"].map((figure) =>
                figures(renderedCategory(0, "value")).get(figure),
            ),
        ).toEqual(["6,500", "3.50", "+100"]);
    });

    it("shows a dash for the per-win figures of a length without wins", () => {
        const tonpusen = renderedCategory(1, "overview");

        expect(tonpusen.querySelector("h2")?.textContent).toBe("Tonpuu");
        expect(
            ["Riichi", "Avg win turn", "Tsumo rate", "Win rate", "Tenpai at draw"].map((figure) =>
                figures(tonpusen).get(figure),
            ),
        ).toEqual(["—", "—", "—", "0.0%", "—"]);
        expect(figures(renderedCategory(1, "value")).get("Avg win points")).toBe("—");
    });

    it("names the yaku most achieved first, ties by id", () => {
        const hanchan = renderedCategory(0, "value");

        expect(
            [...hanchan.querySelectorAll(".stats-yaku-name")].map((name) => name.textContent),
        ).toEqual(["Pinfu", "Menzen Tsumo", "Riichi", "Ippatsu", "Double Riichi"]);
    });
});

describe("mountStatsView", () => {
    it("shows a guest the register prompt without asking for stats", async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            Response.json({
                user: { character: null, is_guest: true, username: "Nanashi-1234" },
            }),
        );
        vi.stubGlobal("fetch", fetchMock);
        const host = document.createElement("main");
        document.body.append(host);

        mountStatsView(host, new URL("/stats", "http://localhost"));
        await settled();

        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(["/api/lobby/session"]);
        expect(host.querySelector(".lobby-empty-hint a")?.getAttribute("href")).toBe("/register");
        expect(host.querySelector(".stats-category")).toBeNull();
    });

    it("opens the tab the URL names and keeps a clicked tab in the URL", async () => {
        const host = await mountedStats("/stats?tab=riichi");

        expect(tabPanel(host).getAttribute("aria-labelledby")).toBe("stats-tab-riichi");
        expect(
            ["Riichi win rate", "Ippatsu rate", "Double Riichi wins", "First riichi"].map(
                (figure) => figures(tabPanel(host)).get(figure),
            ),
        ).toEqual(["40.0%", "50.0%", "1", "80.0%"]);
        clickTab(host, "calls");
        expect(tabPanel(host).getAttribute("aria-labelledby")).toBe("stats-tab-calls");
        expect(
            ["Win rate after calling", "Avg deal-in value"].map((figure) =>
                figures(tabPanel(host)).get(figure),
            ),
        ).toEqual(["16.7%", "6,000"]);
        expect(window.location.search).toBe("?tab=calls");
        clickTab(host, "overview");
        expect(window.location.search).toBe("");
    });
});
