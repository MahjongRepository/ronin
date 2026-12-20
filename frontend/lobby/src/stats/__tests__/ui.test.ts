import { afterEach, describe, expect, it, vi } from "vitest";

import { mountPlayerStatsView, mountPlayersListView, mountStatsView } from "@/stats";
import { createPlayerStatsState, parseStats } from "@/stats/state";
import { renderPlayerStats } from "@/stats/ui";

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
    score_delta: -4200,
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

const HANCHAN_WITHOUT_WINS = {
    game_type: "hanchan",
    places: [0, 1, 0, 0],
    rounds: 5,
};

const TONPUSEN = { ...HANCHAN, game_type: "tonpusen" };

const PLAYERS = {
    players: [
        { ...HANCHAN, is_bot: false, username: "dev" },
        { game_type: "hanchan", is_bot: false, places: [0, 0, 0, 3], rounds: 30, username: "bob" },
        { game_type: "hanchan", is_bot: false, places: [3, 0, 0, 0], rounds: 30, username: "amy" },
        {
            game_type: "hanchan",
            is_bot: true,
            places: [0, 1, 0, 0],
            rounds: 9,
            username: "ai-hard",
        },
        { ...TONPUSEN, is_bot: false, username: "cat" },
    ],
};

const DEV_SESSION = { user: { character: 1, is_guest: false, username: "dev" } };
const GUEST_SESSION = { user: { character: null, is_guest: true, username: "Nanashi-4821" } };

function renderedCategories(categories: readonly object[]): Element[] {
    const state = createPlayerStatsState();
    const parsed = parseStats({ categories });
    state.card = parsed === null ? null : { categories: parsed, isBot: false, username: "dev" };
    state.viewer = "dev";
    const host = document.createElement("main");
    document.body.append(host);
    renderPlayerStats(host, state, "dev");
    return [...host.querySelectorAll(".stats-category")];
}

function renderedCategory(category: object): Element {
    const [drawn] = renderedCategories([category]);
    if (drawn === undefined) {
        throw new Error("category not drawn");
    }
    return drawn;
}

function labelWithoutHint(row: Element): string {
    const hint = row.querySelector('[role="tooltip"]')?.textContent ?? "";
    return (row.querySelector("dt")?.textContent ?? "").replace(hint, "").trim();
}

function figures(category: Element): Map<string, string> {
    return new Map(
        [...category.querySelectorAll(".stats-row, .stats-bar-row")].map((row) => [
            labelWithoutHint(row),
            row.querySelector(".stats-value")?.textContent?.trim() ?? "",
        ]),
    );
}

function crowdOfPlayers(count: number): object[] {
    return Array.from({ length: count }, (_entry, index) => ({
        game_type: "hanchan",
        is_bot: false,
        places: [count + 10 - index, 0, 0, 0],
        rounds: 100,
        username: `p${String(index).padStart(2, "0")}`,
    }));
}

function playerNames(host: Element): string[] {
    return [...host.querySelectorAll(".stats-players tbody th a")].map((name) => name.textContent);
}

function clickColumn(host: Element, label: string): void {
    [...host.querySelectorAll<HTMLButtonElement>(".stats-sort")]
        .find((button) => button.textContent.trim() === label)
        ?.click();
}

function currentSection(host: Element): string | undefined {
    return host.querySelector('.stats-tabs [aria-current="page"]')?.textContent?.trim();
}

function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function stubApi(answers: Readonly<Record<string, Response>>): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn((path: string) =>
        Promise.resolve(answers[path] ?? Response.json(DEV_SESSION)),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

function newHost(): HTMLElement {
    const host = document.createElement("main");
    document.body.append(host);
    return host;
}

async function mountedList(
    path: string,
    players: object = PLAYERS,
    session: object = DEV_SESSION,
): Promise<HTMLElement> {
    stubApi({
        "/api/lobby/session": Response.json(session),
        "/api/lobby/stats/players": Response.json(players),
    });
    window.history.replaceState(null, "", path);
    const host = newHost();
    mountPlayersListView(host, new URL(window.location.href));
    await settled();
    return host;
}

async function mountedPlayerPage(username: string, card: Response): Promise<HTMLElement> {
    stubApi({ [`/api/lobby/stats/players/${username}`]: card });
    const host = newHost();
    mountPlayerStatsView(host, username);
    await settled();
    return host;
}

afterEach(() => {
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
});

describe("renderPlayerStats", () => {
    it("derives a length's place rates, averages and win shares from its counters", () => {
        const shown = figures(renderedCategory(HANCHAN));

        expect(
            ["1st", "Top-2 rate", "Avg place", "Win rate", "Draw rate", "Avg points per round"].map(
                (figure) => shown.get(figure),
            ),
        ).toEqual(["37.5%", "62.5%", "2.25", "5.0%", "12.5%", "-53"]);
        expect(["Riichi", "Open hand", "Dama"].map((share) => shown.get(share))).toEqual([
            "50.0%",
            "25.0%",
            "25.0%",
        ]);
        expect(
            ["Avg win points", "Avg han", "Hand balance per round"].map((figure) =>
                shown.get(figure),
            ),
        ).toEqual(["6,500", "3.50", "+100"]);
    });

    it("shows a dash for the per-win figures of a length without wins", () => {
        const shown = figures(renderedCategory(HANCHAN_WITHOUT_WINS));

        expect(
            ["Riichi", "Avg win turn", "Tsumo rate", "Win rate", "Tenpai at draw"].map((figure) =>
                shown.get(figure),
            ),
        ).toEqual(["—", "—", "—", "0.0%", "—"]);
        expect(shown.get("Avg win points")).toBe("—");
    });

    it("names the yaku most achieved first, ties by id", () => {
        const hanchan = renderedCategory(HANCHAN);

        expect(
            [...hanchan.querySelectorAll(".stats-yaku-name")].map((name) => name.textContent),
        ).toEqual(["Pinfu", "Menzen Tsumo", "Riichi", "Ippatsu", "Double Riichi"]);
    });
});

describe("mountStatsView", () => {
    it("shows an account its own card at its player page, the card requested with the session", async () => {
        const fetchMock = stubApi({
            "/api/lobby/session": Response.json(DEV_SESSION),
            "/api/lobby/stats": Response.json({
                categories: [HANCHAN],
                is_bot: false,
                username: "dev",
            }),
        });
        const host = newHost();

        mountStatsView(host);
        expect(fetchMock.mock.calls.map(([apiPath]) => apiPath)).toEqual([
            "/api/lobby/session",
            "/api/lobby/stats",
        ]);
        await settled();

        expect(window.location.pathname).toBe("/stats/players/dev");
        expect(currentSection(host)).toBe("My stats");
        expect(host.querySelector(".stats-player-header h2")?.textContent).toBe("dev");
    });

    it("fails rather than show another account's card at the session's own address", async () => {
        stubApi({
            "/api/lobby/session": Response.json(DEV_SESSION),
            "/api/lobby/stats": Response.json({
                categories: [HANCHAN],
                is_bot: false,
                username: "bob",
            }),
        });
        vi.spyOn(console, "error").mockImplementation(() => {});
        const host = newHost();

        mountStatsView(host);
        await settled();

        expect(window.location.pathname).toBe("/");
        expect(host.querySelector(".stats-player-header")).toBeNull();
    });
});

describe("mountPlayersListView", () => {
    it("ranks hanchan players by games, re-sorts on a header click and marks your own row", async () => {
        const host = await mountedList("/stats/players");

        expect(currentSection(host)).toBe("All players");
        expect(playerNames(host)).toEqual(["dev", "amy", "bob"]);
        expect(host.querySelector(".stats-players-own a")?.getAttribute("href")).toBe(
            "/stats/players/dev",
        );
        expect(host.querySelector('[aria-sort="descending"]')?.textContent?.trim()).toBe("Games");
        clickColumn(host, "Avg place");
        expect(playerNames(host)).toEqual(["amy", "dev", "bob"]);
        expect(host.querySelector('[aria-sort="ascending"]')?.textContent?.trim()).toBe(
            "Avg place",
        );
        clickColumn(host, "Avg place");
        expect(playerNames(host)).toEqual(["bob", "dev", "amy"]);
    });

    it("pages the players by 50 for a guest too, numbering on, and goes back to the first page on a re-sort", async () => {
        const host = await mountedList(
            "/stats/players",
            { players: crowdOfPlayers(51) },
            GUEST_SESSION,
        );
        const [previous, next] = host.querySelectorAll<HTMLButtonElement>(".stats-pager button");

        expect(playerNames(host)).toHaveLength(50);
        expect(previous?.disabled).toBe(true);
        next?.click();
        expect(playerNames(host)).toEqual(["p50"]);
        expect(host.querySelector("tbody .stats-players-rank")?.textContent).toBe("51");
        expect(host.querySelector(".stats-pager-range")?.textContent).toBe("51–51 of 51");
        clickColumn(host, "Player");
        expect(playerNames(host)[0]).toBe("p00");
    });

    it("keeps the list's sort and bots in its URL and links a player page back there", async () => {
        const host = await mountedList("/stats/players?sort=avgPlace&order=asc&bots=1");

        expect(playerNames(host)).toEqual(["amy", "ai-hard", "dev", "bob"]);
        host.querySelector<HTMLButtonElement>(".stats-bots-switch")?.click();
        expect(window.location.search).toBe("?sort=avgPlace&order=asc");
        const page = await mountedPlayerPage(
            "amy",
            Response.json({ categories: [], is_bot: false, username: "amy" }),
        );
        const allPlayers = [...page.querySelectorAll(".stats-tabs a")].at(-1);
        expect(allPlayers?.getAttribute("href")).toBe("/stats/players?sort=avgPlace&order=asc");
    });
});

describe("mountPlayersListView paging and leaving", () => {
    it("moves a page past the end to the last page, in the URL and the all players link too", async () => {
        const host = await mountedList("/stats/players?page=99", { players: crowdOfPlayers(51) });

        expect(playerNames(host)).toEqual(["p50"]);
        expect(window.location.search).toBe("?page=2");
        expect([...host.querySelectorAll(".stats-tabs a")].at(-1)?.getAttribute("href")).toBe(
            "/stats/players?page=2",
        );
    });

    it("asks for the players together with the session and draws nothing once left", async () => {
        const fetchMock = stubApi({ "/api/lobby/stats/players": Response.json(PLAYERS) });
        const host = newHost();

        mountPlayersListView(host, new URL("/stats/players", "http://localhost")).unmount();
        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
            "/api/lobby/session",
            "/api/lobby/stats/players",
        ]);
        await settled();

        expect(host.querySelector(".stats-players")).toBeNull();
    });
});
