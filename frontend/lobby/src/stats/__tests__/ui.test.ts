import { afterEach, describe, expect, it, vi } from "vitest";

import { mountStatsView } from "@/stats";
import { createStatsState, parseStats } from "@/stats/state";
import { renderStats } from "@/stats/ui";

const HANCHAN = {
    called: 6,
    deal_ins: 3,
    final_score_tenths: 1234,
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
    yaku: { "0": 1, "1": 2, "12": 2 },
};

const TONPUSEN_WITHOUT_WINS = {
    game_type: "tonpusen",
    places: [0, 1, 0, 0],
    rounds: 5,
};

function renderedCategory(index: number): Element {
    const state = createStatsState();
    state.categories = parseStats({ categories: [HANCHAN, TONPUSEN_WITHOUT_WINS] });
    const host = document.createElement("main");
    document.body.append(host);
    renderStats(host, state);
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

function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

describe("renderStats", () => {
    it("derives a length's place rates, averages and win shares from its counters", () => {
        const hanchan = renderedCategory(0);

        expect(hanchan.querySelector("h2")?.textContent).toBe("Hanchan");
        expect(
            ["1st", "Avg place", "Avg result", "Win rate", "Avg win points"].map((figure) =>
                figures(hanchan).get(figure),
            ),
        ).toEqual(["37.5%", "2.25", "+15.4", "5.0%", "6,500"]);
        expect(["Riichi", "Open hand", "Dama"].map((share) => figures(hanchan).get(share))).toEqual(
            ["50.0%", "25.0%", "25.0%"],
        );
    });

    it("shows a dash for the per-win figures of a length without wins", () => {
        const tonpusen = renderedCategory(1);

        expect(tonpusen.querySelector("h2")?.textContent).toBe("Tonpuu");
        expect(
            ["Riichi", "Avg win points", "Avg win turn", "Tsumo rate", "Win rate"].map((figure) =>
                figures(tonpusen).get(figure),
            ),
        ).toEqual(["—", "—", "—", "—", "0.0%"]);
    });

    it("names the yaku most achieved first, ties by id", () => {
        const hanchan = renderedCategory(0);

        expect(
            [...hanchan.querySelectorAll(".stats-yaku-name")].map((name) => name.textContent),
        ).toEqual(["Riichi", "Pinfu", "Menzen Tsumo"]);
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

        mountStatsView(host);
        await settled();

        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(["/api/lobby/session"]);
        expect(host.querySelector(".lobby-empty-hint a")?.getAttribute("href")).toBe("/register");
        expect(host.querySelector(".stats-category")).toBeNull();
    });
});
