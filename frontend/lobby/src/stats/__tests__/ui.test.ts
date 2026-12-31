import { rankName } from "@ronin/shared/rank-names";
import { yakuName } from "@ronin/shared/yaku-names";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseSession, rememberSession } from "@/app/session";
import { type MessageKey, t } from "@/i18n";
import {
    mountPlayerStatsView,
    mountPlayersListView,
    mountStatsView,
    mountYakumanView,
} from "@/stats";
import { createPlayerStatsState, parsePlayerStatsCard } from "@/stats/player-state";
import { renderPlayerStats } from "@/stats/ui";

const HANCHAN = {
    by_opponents: {},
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
    recent: [],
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
    win_points: 26_000,
    win_turns: 45,
    wins_below_mangan: 1,
    wins_dama: 1,
    wins_open: 1,
    wins_riichi: 2,
    wins_uradora: 1,
    wins_yakuman: 2,
    yaku: { "0": 1, "1": 1, "12": 2, "3": 1, "8": 1 },
};

const HANCHAN_WITHOUT_WINS = {
    by_opponents: {},
    game_type: "hanchan",
    places: [0, 1, 0, 0],
    recent: [],
    rounds: 5,
};

const SANMA = { ...HANCHAN, game_type: "sanma_hanchan", places: [2, 1, 1, 0], rounds: 30 };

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
        { ...SANMA, is_bot: false, username: "san" },
        { game_type: "one_round", is_bot: false, places: [1, 0, 0], username: "new" },
    ],
};

const NO_MEDALS = { bronze: 0, gold: 0, silver: 0 };

const DEV_SESSION = { user: { character: 1, is_guest: false, username: "dev" } };
const GUEST_SESSION = { user: { character: null, is_guest: true, username: "Nanashi-4821" } };

function renderedCategories(categories: readonly object[]): Element[] {
    const state = createPlayerStatsState();
    state.card = parsePlayerStatsCard({
        categories,
        is_bot: false,
        medals: NO_MEDALS,
        ranks: [],
        username: "dev",
    });
    state.viewer = "dev";
    const host = document.createElement("main");
    document.body.append(host);
    renderPlayerStats(host, state, {
        selectLength: () => {},
        selectMode: () => {},
        selectOpponents: () => {},
        selectRecentSize: () => {},
        showAllGames: () => {},
        showsAchievements: true,
        username: "dev",
    });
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

function figures(category: Element, labels: readonly MessageKey[]): (string | undefined)[] {
    const shown = new Map(
        [...category.querySelectorAll(".stats-row, .stats-bar-row")].map((row) => [
            labelWithoutHint(row),
            row.querySelector(".stats-value")?.textContent?.trim() ?? "",
        ]),
    );
    return labels.map((label) => shown.get(t(label)));
}

const PLAYER_FIGURES: readonly MessageKey[] = [
    "stats.win_rate",
    "stats.tsumo_rate",
    "stats.avg_win_points",
];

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
    return [...host.querySelectorAll(".ranking tbody th a")].map((name) => name.textContent);
}

function plottedPlaces(host: Element): number[] {
    const line = host.querySelector(".stats-recent-line")?.getAttribute("d") ?? "";
    return line
        .slice(1)
        .split("L")
        .map((point) => Number(point.split(" ")[1]) + 0.5);
}

function clickMode(host: Element, label: string): void {
    [...host.querySelectorAll<HTMLButtonElement>(".mode-switch button")]
        .find((button) => button.textContent.trim() === label)
        ?.click();
}

function clickOpponents(host: Element, label: MessageKey): void {
    const opponents = host.querySelector(".stats-opponents");
    if (opponents !== null) {
        clickMode(opponents, t(label));
    }
}

function placeRates(host: Element): (string | undefined)[] {
    return [...host.querySelectorAll(".stats-bar-row .stats-value")].map((rate) =>
        rate.textContent.trim(),
    );
}

function gamesLink(host: Element): string | null | undefined {
    return host.querySelector(".stats-player-games")?.getAttribute("href");
}

function clickColumn(host: Element, label: MessageKey): void {
    [...host.querySelectorAll<HTMLButtonElement>(".ranking-sort")]
        .find((button) => button.textContent.trim() === t(label))
        ?.click();
}

function sectionLinks(host: Element): (string | null)[] {
    return [...host.querySelectorAll(".stats-tabs a")].map((link) => link.getAttribute("href"));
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
    mountPlayerStatsView(host, username, new URL(window.location.href));
    await settled();
    return host;
}

afterEach(() => {
    rememberSession(null);
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
});

describe("renderPlayerStats", () => {
    it("derives a length's place rates, averages and win shares from its counters", () => {
        const category = renderedCategory(HANCHAN);

        expect(
            figures(category, [
                "stats.place.first",
                "stats.top_two_rate",
                "stats.avg_place",
                "stats.win_rate",
                "stats.draw_rate",
                "stats.points_per_round",
            ]),
        ).toEqual(["37.5%", "62.5%", "2.25", "5.0%", "12.5%", "−53"]);
        expect(
            figures(category, ["stats.wins.riichi", "stats.wins.open", "stats.wins.dama"]),
        ).toEqual(["50.0%", "25.0%", "25.0%"]);
        expect(
            figures(category, [
                "stats.avg_win_points",
                "stats.avg_han",
                "stats.hand_balance_per_round",
            ]),
        ).toEqual(["6,500", "3.50", "+100"]);
    });

    it("shows a dash for the per-win figures of a length without wins", () => {
        expect(
            figures(renderedCategory(HANCHAN_WITHOUT_WINS), [
                "stats.wins.riichi",
                "stats.avg_win_turn",
                "stats.tsumo_rate",
                "stats.win_rate",
                "stats.tenpai_at_draw",
                "stats.avg_win_points",
            ]),
        ).toEqual(["—", "—", "—", "0.0%", "—", "—"]);
    });

    it("names the yaku most achieved first, ties by id", () => {
        const hanchan = renderedCategory(HANCHAN);

        expect(
            [...hanchan.querySelectorAll(".stats-yaku-name")].map((name) => name.textContent),
        ).toEqual([12, 0, 1, 3, 8].map(yakuName));
    });
});

describe("mountPlayerStatsView", () => {
    it("switches a player's card between four and three players, skipping a type it does not know", async () => {
        const unknown = { game_type: "one_round", places: [1, 0, 0] };
        const host = await mountedPlayerPage(
            "amy",
            Response.json({
                categories: [HANCHAN, SANMA, unknown],
                is_bot: false,
                medals: NO_MEDALS,
                ranks: [],
                username: "amy",
            }),
        );
        const hanchan = figures(host, PLAYER_FIGURES);

        clickMode(host, "3 players");
        expect(placeRates(host)).toEqual(["50.0%", "25.0%", "25.0%"]);
        expect(gamesLink(host)).toBe("/games?scope=all&type=sanma_hanchan&player=amy&exact=1");
        expect(window.location.search).toBe("?type=sanma_hanchan");
        clickMode(host, "4 players");
        expect(placeRates(host)).toHaveLength(4);
        expect(figures(host, PLAYER_FIGURES)).toEqual(hanchan);
        expect(gamesLink(host)).toBe("/games?scope=all&type=hanchan&player=amy&exact=1");
    });

    it("narrows the whole card to the chosen opponents, in its address and past a mode switch", async () => {
        const people = { places: [1, 0, 0, 0], recent: [1], rounds: 10 };
        window.history.replaceState(null, "", "/stats/players/amy");
        const card = {
            categories: [{ ...HANCHAN, by_opponents: { people }, recent: [4, 1] }, SANMA],
            is_bot: false,
            medals: NO_MEDALS,
            ranks: [],
            username: "amy",
        };
        const host = await mountedPlayerPage("amy", Response.json(card));
        expect(plottedPlaces(host)).toEqual([4, 1]);

        clickOpponents(host, "stats.opponents.people");
        expect(placeRates(host)).toEqual(["100.0%", "0.0%", "0.0%", "0.0%"]);
        expect(plottedPlaces(host)).toEqual([1]);
        expect(window.location.search).toBe("?opponents=people");

        clickMode(host, "3 players");
        expect(window.location.search).toBe("?type=sanma_hanchan&opponents=people");
        expect(placeRates(host)).toEqual([]);

        const reopened = await mountedPlayerPage("amy", Response.json(card));
        expect(placeRates(reopened)).toEqual([]);
        clickOpponents(reopened, "stats.opponents.all");
        expect(placeRates(reopened)).toEqual(["50.0%", "25.0%", "25.0%"]);
    });

    it("plots the newest games of the chosen size and offers only sizes that show more", async () => {
        const recent = Array.from({ length: 21 }, (_place, index) => (index % 4) + 1);
        const few = { places: [0, 1, 0, 0], recent: [2], rounds: 10 };
        const host = await mountedPlayerPage(
            "amy",
            Response.json({
                categories: [{ ...HANCHAN, by_opponents: { people: few }, recent }],
                is_bot: false,
                medals: NO_MEDALS,
                ranks: [],
                username: "amy",
            }),
        );

        expect(plottedPlaces(host)).toEqual(recent.slice(-10));
        clickMode(host, "50");
        expect(plottedPlaces(host)).toEqual(recent);
        clickOpponents(host, "stats.opponents.people");
        expect(plottedPlaces(host)).toEqual([2]);
        expect(host.querySelector(".stats-recent-header button")).toBeNull();
    });

    it("gives each mode switch its own history entry, but none for the mode already shown", async () => {
        const card = {
            categories: [HANCHAN, SANMA],
            is_bot: false,
            medals: NO_MEDALS,
            ranks: [],
            username: "amy",
        };
        const page = await mountedPlayerPage("amy", Response.json(card));
        const list = await mountedList("/stats/players");
        const entries = window.history.length;

        clickMode(page, "4 players");
        clickMode(list, "4 players");
        expect(window.history.length).toBe(entries);
        clickMode(page, "3 players");
        clickMode(list, "3 players");
        expect(window.history.length).toBe(entries + 2);
    });

    it("keeps an asked-for sanma card for a player without sanma games and links to no games", async () => {
        window.history.replaceState(null, "", "?type=sanma_hanchan");
        const host = await mountedPlayerPage(
            "amy",
            Response.json({
                categories: [HANCHAN],
                is_bot: false,
                medals: NO_MEDALS,
                ranks: [],
                username: "amy",
            }),
        );

        expect(placeRates(host)).toEqual([]);
        expect(gamesLink(host)).toBeUndefined();
        clickMode(host, "4 players");
        expect(placeRates(host)).toHaveLength(4);
    });

    it("opens on sanma for a player who finished no hanchan and keeps a chosen hanchan in the address", async () => {
        const card = {
            categories: [SANMA],
            is_bot: false,
            medals: NO_MEDALS,
            ranks: [],
            username: "san",
        };
        const host = await mountedPlayerPage("san", Response.json(card));

        expect(placeRates(host)).toHaveLength(3);
        clickMode(host, "4 players");
        const reloaded = await mountedPlayerPage("san", Response.json(card));
        expect(window.location.search).toBe("?type=hanchan");
        expect(placeRates(reloaded)).toEqual([]);
    });

    it("adds both lengths up until one is chosen, a length kept through a mode switch and in the games link", async () => {
        const hanchan = { ...HANCHAN, recent: [4, 1] };
        const tonpusen = { ...TONPUSEN, places: [8, 0, 0, 0], recent: [1, 2, 3], rounds: 20 };
        const card = {
            categories: [hanchan, tonpusen, SANMA],
            is_bot: false,
            medals: NO_MEDALS,
            ranks: [],
            username: "amy",
        };
        window.history.replaceState(null, "", "/stats/players/amy");
        const host = await mountedPlayerPage("amy", Response.json(card));
        expect(placeRates(host)).toEqual(["68.8%", "12.5%", "6.3%", "12.5%"]);
        expect(figures(host, ["stats.max_dealer_repeats"])).toEqual(["2"]);
        expect(host.querySelectorAll(".stats-recent")).toHaveLength(2);

        clickMode(host, t("game_type.tonpusen"));
        expect(placeRates(host)).toEqual(["100.0%", "0.0%", "0.0%", "0.0%"]);
        expect(plottedPlaces(host)).toEqual([1, 2, 3]);
        expect(gamesLink(host)).toBe(
            "/games?scope=all&type=hanchan&length=tonpusen&player=amy&exact=1",
        );
        clickMode(host, "3 players");
        expect(window.location.search).toBe("?type=sanma_hanchan&length=tonpusen");
        expect(placeRates(host)).toEqual([]);
        const reopened = await mountedPlayerPage("amy", Response.json(card));
        expect(placeRates(reopened)).toEqual([]);
        expect(sectionLinks(reopened)[1]).toBe("/stats/players?type=sanma_hanchan&length=tonpusen");
    });

    it("offers all games past an empty length only where there are some, dropping the opponents too", async () => {
        window.history.replaceState(null, "", "/stats/players/ton?length=hanchan&opponents=people");
        const host = await mountedPlayerPage(
            "ton",
            Response.json({
                categories: [TONPUSEN],
                is_bot: false,
                medals: NO_MEDALS,
                ranks: [],
                username: "ton",
            }),
        );

        clickMode(host, "3 players");
        expect(host.querySelector(".lobby-empty-retry")).toBeNull();
        clickMode(host, "4 players");
        host.querySelector<HTMLButtonElement>(".lobby-empty-retry")?.click();
        expect(placeRates(host)).toHaveLength(4);
        expect(window.location.search).toBe("");
    });

    it("shows the rank of a player whose only games are three-player tonpuu ones", async () => {
        const ranked = {
            needed: 400,
            people_games: 0,
            people_place_sum: 0,
            points: 250,
            rank: "1d",
            seats: 3,
            solo_games: 4,
            solo_place_sum: 7,
        };
        const host = await mountedPlayerPage(
            "ton",
            Response.json({
                categories: [{ ...SANMA, game_type: "sanma_tonpusen" }],
                is_bot: false,
                medals: NO_MEDALS,
                ranks: [ranked],
                username: "ton",
            }),
        );

        expect(placeRates(host)).toHaveLength(3);
        expect(host.querySelector(".stats-ranked .lobby-ranked-rank")?.textContent?.trim()).toBe(
            `${rankName("1d")}, 250 / 400`,
        );
        expect(host.querySelector(".stats-ranked-place")?.textContent).toBe(
            t("stats.ranked.avg_place", { place: "1.75" }),
        );
    });

    it("moves an old hard bot's address to its level's page, never offering achievements", async () => {
        window.history.replaceState(null, "", "/stats/players/ai-zeus");
        const card = {
            categories: [HANCHAN, SANMA],
            is_bot: true,
            medals: NO_MEDALS,
            ranks: [],
            username: "ai-hard",
        };
        stubApi({ "/api/lobby/stats/players/ai-zeus": Response.json(card) });
        const host = newHost();
        const entries = window.history.length;

        mountPlayerStatsView(host, "ai-zeus", new URL(window.location.href));
        expect(host.querySelector("h2")?.textContent).toBe("ai-zeus");
        expect(host.querySelector(".stats-player-achievements")).toBeNull();
        await settled();

        expect(window.location.pathname).toBe("/stats/players/ai-hard");
        expect(window.history.length).toBe(entries);
        expect(host.querySelector("h2")?.textContent).toBe("ai-hard");
        expect(host.querySelector(".stats-player-achievements")).toBeNull();

        clickMode(host, "3 players");
        expect(window.location.pathname).toBe("/stats/players/ai-hard");
        expect(window.location.search).toBe("?type=sanma_hanchan");
    });
});

describe("mountStatsView", () => {
    it("shows an account its own card at its player page, the card requested with the session", async () => {
        const fetchMock = stubApi({
            "/api/lobby/session": Response.json(DEV_SESSION),
            "/api/lobby/stats": Response.json({
                categories: [HANCHAN],
                is_bot: false,
                medals: NO_MEDALS,
                ranks: [],
                username: "dev",
            }),
        });
        const host = newHost();

        mountStatsView(host, new URL("/stats", "http://localhost"));
        expect(fetchMock.mock.calls.map(([apiPath]) => apiPath)).toEqual([
            "/api/lobby/session",
            "/api/lobby/stats",
        ]);
        await settled();

        expect(window.location.pathname).toBe("/stats/players/dev");
        expect(currentSection(host)).toBe(t("stats.tab.mine"));
        expect(host.querySelector(".stats-player-header h2")?.textContent).toBe("dev");
    });

    it("fails rather than show another account's card at the session's own address", async () => {
        stubApi({
            "/api/lobby/session": Response.json(DEV_SESSION),
            "/api/lobby/stats": Response.json({
                categories: [HANCHAN],
                is_bot: false,
                medals: NO_MEDALS,
                ranks: [],
                username: "bob",
            }),
        });
        vi.spyOn(console, "error").mockImplementation(() => {});
        const host = newHost();

        mountStatsView(host, new URL("/stats", "http://localhost"));
        await settled();

        expect(window.location.pathname).toBe("/");
        expect(host.querySelector(".stats-player-header")).toBeNull();
    });
});

describe("the stats tabs", () => {
    it("mark a known viewer's own page while its card is still loading", async () => {
        rememberSession(parseSession(DEV_SESSION));
        vi.stubGlobal("fetch", (path: string) =>
            path === "/api/lobby/session"
                ? Promise.resolve(Response.json(DEV_SESSION))
                : new Promise(() => {}),
        );
        const own = newHost();
        const other = newHost();

        mountPlayerStatsView(own, "dev", new URL(window.location.href));
        mountPlayerStatsView(other, "bob", new URL(window.location.href));
        await settled();

        expect(currentSection(own)).toBe(t("stats.tab.mine"));
        expect(currentSection(other)).toBeUndefined();
    });

    it("carry the shown mode both ways, the list keeping its bots but starting from its first page", async () => {
        const list = await mountedList("/stats/players?page=2&bots=1", {
            players: crowdOfPlayers(51),
        });
        const card = {
            categories: [HANCHAN, SANMA],
            is_bot: false,
            medals: NO_MEDALS,
            ranks: [],
            username: "dev",
        };
        const page = await mountedPlayerPage("dev", Response.json(card));

        clickMode(page, "3 players");
        expect(sectionLinks(page)[1]).toBe("/stats/players?type=sanma_hanchan&bots=1");
        clickMode(list, "3 players");
        expect(sectionLinks(list)[0]).toBe("/stats?type=sanma_hanchan");
        clickMode(list, "4 players");
        expect(sectionLinks(list)[0]).toBe("/stats?type=hanchan");

        stubApi({
            "/api/lobby/session": Response.json(DEV_SESSION),
            "/api/lobby/stats": Response.json(card),
        });
        const own = newHost();
        mountStatsView(own, new URL("/stats?type=sanma_hanchan", "http://localhost"));
        await settled();
        expect(placeRates(own)).toHaveLength(3);
        expect(window.location.search).toBe("?type=sanma_hanchan");
    });
});

describe("mountPlayersListView", () => {
    it("lists players without a rank by games, a player of both lengths once, re-sorts on a header click and marks your own row", async () => {
        const host = await mountedList("/stats/players");

        expect(currentSection(host)).toBe(t("stats.tab.all"));
        expect(playerNames(host)).toEqual(["cat", "dev", "amy", "bob"]);
        expect(host.querySelector(".ranking-own a")?.getAttribute("href")).toBe(
            "/stats/players/dev",
        );
        expect(host.querySelector('[aria-sort="descending"]')?.textContent?.trim()).toBe(
            t("stats.players.column.rank"),
        );
        clickColumn(host, "stats.players.column.avg_place");
        expect(playerNames(host)).toEqual(["amy", "cat", "dev", "bob"]);
        expect(host.querySelector('[aria-sort="ascending"]')?.textContent?.trim()).toBe(
            t("stats.players.column.avg_place"),
        );
        clickColumn(host, "stats.players.column.avg_place");
        expect(playerNames(host)).toEqual(["bob", "cat", "dev", "amy"]);
    });

    it("sorts by rank and then points from the highest or the lowest, players without a rank always last", async () => {
        const ranks = ["1d", "7d", "1d", undefined, "4d", "1k"];
        const points = [90, 1500, 310, undefined, 0, 299];
        const host = await mountedList("/stats/players", {
            players: crowdOfPlayers(ranks.length).map((player, index) =>
                Object.assign(player, { points: points[index], rank: ranks[index] }),
            ),
        });

        expect(playerNames(host)).toEqual(["p01", "p04", "p02", "p00", "p05", "p03"]);
        clickColumn(host, "stats.players.column.rank");
        expect(playerNames(host)).toEqual(["p05", "p00", "p02", "p04", "p01", "p03"]);
    });

    it("lists only the chosen game type's players, in its URL and their links too", async () => {
        const host = await mountedList("/stats/players");

        clickMode(host, "3 players");

        expect(playerNames(host)).toEqual(["san"]);
        expect(window.location.search).toBe("?type=sanma_hanchan");
        expect(host.querySelector(".ranking-name a")?.getAttribute("href")).toBe(
            "/stats/players/san?type=sanma_hanchan",
        );

        clickMode(host, "4 players");
        clickMode(host, t("game_type.tonpusen"));
        expect(playerNames(host)).toEqual(["cat"]);
        expect(window.location.search).toBe("?length=tonpusen");
        expect(host.querySelector(".ranking-name a")?.getAttribute("href")).toBe(
            "/stats/players/cat?length=tonpusen",
        );
    });

    it("sorts three-player lists by rank when the asked-for sort is one they do not show", async () => {
        const host = await mountedList("/stats/players?sort=topTwoRate");

        clickMode(host, "3 players");

        expect(window.location.search).toBe("?type=sanma_hanchan");
        expect(host.querySelector('[aria-sort="descending"]')?.textContent?.trim()).toBe(
            t("stats.players.column.rank"),
        );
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
        expect(host.querySelector("tbody .ranking-place")?.textContent).toBe("51");
        expect(host.querySelector(".stats-pager-range")?.textContent).toBe(
            t("stats.players.range", { first: 51, last: 51, total: 51 }),
        );
        clickColumn(host, "stats.players.column.username");
        expect(playerNames(host)[0]).toBe("p00");
    });

    it("keeps the list's sort and bots in its URL and links a player page back there", async () => {
        const host = await mountedList("/stats/players?sort=avgPlace&order=asc&bots=1");

        expect(playerNames(host)).toEqual(["amy", "ai-hard", "cat", "dev", "bob"]);
        host.querySelector<HTMLButtonElement>(".games-switch")?.click();
        expect(window.location.search).toBe("?sort=avgPlace&order=asc");
        const page = await mountedPlayerPage(
            "amy",
            Response.json({
                categories: [],
                is_bot: false,
                medals: NO_MEDALS,
                ranks: [],
                username: "amy",
            }),
        );
        expect(sectionLinks(page)[1]).toBe("/stats/players?sort=avgPlace&order=asc");
    });
});

describe("mountPlayersListView paging and leaving", () => {
    it("moves a page past the end to the last page, in the URL and the all players link too", async () => {
        const host = await mountedList("/stats/players?page=99", { players: crowdOfPlayers(51) });

        expect(playerNames(host)).toEqual(["p50"]);
        expect(window.location.search).toBe("?page=2");
        expect(sectionLinks(host)[1]).toBe("/stats/players?page=2");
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

        expect(host.querySelector(".ranking")).toBeNull();
    });
});

function yakumanNames(host: Element): string[] {
    return [...host.querySelectorAll(".stats-yakuman-name")].map((name) => name.textContent);
}

function yakumanReplays(host: Element): (string | null)[] {
    return [...host.querySelectorAll(".stats-yakuman-replay")].map((link) =>
        link.getAttribute("href"),
    );
}

describe("mountYakumanView", () => {
    it("lists the chosen mode's wins with their replays, a counted yakuman named so and bots only when asked for", async () => {
        const win = {
            game_type: "hanchan",
            is_bot: false,
            started_at: "2026-12-20T10:00:00Z",
            username: "dev",
            yaku: [102, 107],
        };
        stubApi({
            "/api/lobby/stats/yakuman": Response.json({
                wins: [
                    { ...win, replay_url: "/play/history/a?seat=1&round=4" },
                    {
                        ...win,
                        is_bot: true,
                        replay_url: "/play/history/b?seat=0&round=2",
                        yaku: [],
                    },
                    {
                        ...win,
                        game_type: "sanma_hanchan",
                        replay_url: "/play/history/c?seat=2&round=0",
                        yaku: [100],
                    },
                    {
                        ...win,
                        game_type: "sanma_tonpusen",
                        replay_url: "/play/history/d?seat=0&round=1",
                        yaku: [100],
                    },
                ],
            }),
        });
        window.history.replaceState(null, "", "/stats/yakuman");
        const host = newHost();
        mountYakumanView(host, new URL(window.location.href));
        await settled();

        expect(yakumanNames(host)).toEqual([`${yakuName(102)} and ${yakuName(107)}`]);
        expect(yakumanReplays(host)).toEqual(["/play/history/a?seat=1&round=4"]);
        host.querySelector<HTMLButtonElement>(".games-switch")?.click();
        expect(yakumanNames(host)[1]).toBe(t("stats.yakuman.kazoe"));
        clickMode(host, "3 players");
        expect(yakumanReplays(host)).toEqual([
            "/play/history/c?seat=2&round=0",
            "/play/history/d?seat=0&round=1",
        ]);
        expect(window.location.search).toBe("?type=sanma_hanchan&bots=1");
    });
});
