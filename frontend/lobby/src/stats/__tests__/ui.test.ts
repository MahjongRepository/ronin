import { afterEach, describe, expect, it, vi } from "vitest";

import { mountStatsView } from "@/stats";
import { type StatsTab, createStatsState, parseStats } from "@/stats/state";
import { renderStats } from "@/stats/ui";

const HANCHAN = {
    called: 6,
    deal_ins: 3,
    game_type: "hanchan",
    max_dealer_repeats: 2,
    places: [3, 2, 1, 2],
    riichi: 4,
    rounds: 80,
    tsumo: 1,
    win_points: 26_000,
    win_turns: 45,
    wins_dama: 1,
    wins_open: 1,
    wins_riichi: 2,
    yaku: { "0": 1, "1": 2, "12": 2, "3": 1 },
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
            ["1st", "Top-2 rate", "Avg place", "Win rate"].map((figure) =>
                figures(hanchan).get(figure),
            ),
        ).toEqual(["37.5%", "62.5%", "2.25", "5.0%"]);
        expect(["Riichi", "Open hand", "Dama"].map((share) => figures(hanchan).get(share))).toEqual(
            ["50.0%", "25.0%", "25.0%"],
        );
        expect(figures(renderedCategory(0, "value")).get("Avg win points")).toBe("6,500");
    });

    it("shows a dash for the per-win figures of a length without wins", () => {
        const tonpusen = renderedCategory(1, "overview");

        expect(tonpusen.querySelector("h2")?.textContent).toBe("Tonpuu");
        expect(
            ["Riichi", "Avg win turn", "Tsumo rate", "Win rate"].map((figure) =>
                figures(tonpusen).get(figure),
            ),
        ).toEqual(["—", "—", "—", "0.0%"]);
        expect(figures(renderedCategory(1, "value")).get("Avg win points")).toBe("—");
    });

    it("names the yaku most achieved first, ties by id", () => {
        const hanchan = renderedCategory(0, "value");

        expect(
            [...hanchan.querySelectorAll(".stats-yaku-name")].map((name) => name.textContent),
        ).toEqual(["Riichi", "Pinfu", "Menzen Tsumo", "Ippatsu"]);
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
            ["Riichi win rate", "Ippatsu rate", "Double Riichi wins"].map((figure) =>
                figures(tabPanel(host)).get(figure),
            ),
        ).toEqual(["50.0%", "50.0%", "0"]);
        clickTab(host, "calls");
        expect(tabPanel(host).getAttribute("aria-labelledby")).toBe("stats-tab-calls");
        expect(figures(tabPanel(host)).get("Win rate after calling")).toBe("16.7%");
        expect(window.location.search).toBe("?tab=calls");
        clickTab(host, "overview");
        expect(window.location.search).toBe("");
    });
});
