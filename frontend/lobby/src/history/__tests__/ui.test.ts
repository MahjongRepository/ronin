import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { mountHistoryView } from "@/history";
import { createHistoryState, historyFilters, parseHistory } from "@/history/state";
import { renderHistory } from "@/history/ui";

vi.stubEnv("TZ", "Asia/Tokyo");

const VIEWER_GAME = {
    ai_review_url: "/api/replays/g1/tenhou.json",
    duration_seconds: 2700,
    game_id: "g1",
    game_type: "hanchan",
    num_rounds_played: 8,
    players: [
        { final_score: 523, is_viewer: false, is_winner: true, name: "Winner", score: 40_000 },
        { final_score: -150, is_viewer: true, is_winner: false, name: "dev", score: 20_000 },
    ],
    replay_url: "/play/history/g1",
    started_at: "2026-10-24T03:09:00+00:00",
    tournament: null,
    viewer_replay_url: "/play/history/g1?seat=1",
    wind: "南",
};

const NO_ACTIONS = {
    loadMore: () => {},
    searchPlayer: () => {},
    selectGameType: () => {},
    toggleTournament: () => {},
};

function renderGames(
    games: unknown[],
    address = "https://ronin.test/history",
    page: { next_before: string | null; total: number } = {
        next_before: null,
        total: games.length,
    },
): HTMLElement {
    const state = createHistoryState(historyFilters(new URL(address)));
    state.page = parseHistory({ games, ...page });
    const host = document.createElement("main");
    document.body.append(host);
    renderHistory(host, state, NO_ACTIONS);
    return host;
}

function mountHistory(address: string, navigate: (url: string) => void = () => {}): HTMLElement {
    const host = document.createElement("main");
    document.body.append(host);
    mountHistoryView(host, new URL(address), { navigate });
    return host;
}

function answerHistory(...bodies: unknown[]): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn();
    for (const body of bodies) {
        fetchMock.mockResolvedValueOnce(Response.json(body));
    }
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

function filterControls(host: HTMLElement): {
    input: HTMLInputElement;
    select: HTMLSelectElement;
    tournamentSwitch: HTMLButtonElement;
} {
    const input = host.querySelector<HTMLInputElement>(".games-search input");
    const select = host.querySelector<HTMLSelectElement>(".games-select select");
    const tournamentSwitch = host.querySelector<HTMLButtonElement>(".games-switch");
    if (input === null || select === null || tournamentSwitch === null) {
        throw new Error("history filters not drawn");
    }
    return { input, select, tournamentSwitch };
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

afterAll(() => {
    vi.unstubAllEnvs();
});

describe("renderHistory", () => {
    it("shows a game's local start time, rounds, translated type, final scores from tenths, the viewer's replay link and the AI-review log to copy", () => {
        const host = renderGames([VIEWER_GAME]);

        const time = host.querySelector("time.games-time");
        expect(time?.textContent).toMatch(/24.*12:09/);
        expect(time?.getAttribute("datetime")).toBe("2026-10-24T03:09:00.000Z");
        expect([...host.querySelectorAll(".games-meta-tag")].map((tag) => tag.textContent)).toEqual(
            ["45m 0s", "8 rounds"],
        );
        expect(host.querySelector(".games-type")?.textContent).toBe("Hanchan");
        expect(host.querySelector(".games-card-link")?.getAttribute("href")).toBe(
            "/play/history/g1?seat=1",
        );
        expect(host.querySelector(".games-copy-btn")?.getAttribute("data-log-url")).toBe(
            "/api/replays/g1/tenhou.json",
        );
        expect(host.querySelector(".games-standing--me .games-name")?.textContent).toBe("dev");
        expect(
            [...host.querySelectorAll(".games-pts")].map((points) => points.textContent),
        ).toEqual(["+52.3", "-15.0"]);
    });

    it("points an empty history at the lobby's tables", () => {
        const host = renderGames([]);

        const hint = host.querySelector(".lobby-empty-hint");
        expect(hint?.textContent?.replace(/\s+/g, " ").trim()).toBe(
            "Join a table in the lobby. Finished games and their replays show up here.",
        );
        expect([...(hint?.querySelectorAll("a") ?? [])].map((a) => a.getAttribute("href"))).toEqual(
            ["/"],
        );
        expect(host.querySelector(".games-list")).toBeNull();
    });

    it("links each scope tab to the address that changes only it and shows the type, switch and search in use", () => {
        const host = renderGames(
            [VIEWER_GAME],
            "https://ronin.test/history?type=hanchan&player=bob",
        );

        const tabs = [...host.querySelectorAll(".games-tab")].map((tab) => [
            tab.textContent,
            tab.getAttribute("href"),
            tab.getAttribute("aria-current"),
        ]);
        expect(tabs).toEqual([
            ["My games", "/history?type=hanchan&player=bob", "page"],
            ["All games", "/history?scope=all&type=hanchan&player=bob", null],
        ]);
        expect(host.querySelector<HTMLSelectElement>(".games-select select")?.value).toBe(
            "hanchan",
        );
        expect(host.querySelector(".games-switch")?.getAttribute("aria-checked")).toBe("false");
        expect(host.querySelector<HTMLInputElement>(".games-search input")?.value).toBe("bob");
    });

    it("names a tournament game's tournament with a link to its page", () => {
        const host = renderGames([
            { ...VIEWER_GAME, tournament: { name: "Spring Cup", url: "/tournaments/t1" } },
        ]);

        const link = host.querySelector(".games-tournament-link");
        expect(link?.textContent).toBe("Spring Cup");
        expect(link?.getAttribute("href")).toBe("/tournaments/t1");
    });

    it("tells a filtered history with no match apart from an empty one and clears the filters but the scope", () => {
        const host = renderGames([], "https://ronin.test/history?scope=all&tournament=1");

        expect(host.querySelector(".lobby-empty-title")?.textContent).toBe(
            "No games match these filters",
        );
        expect(host.querySelector(".lobby-empty-hint a")?.getAttribute("href")).toBe(
            "/history?scope=all",
        );
    });
});

describe("mountHistoryView", () => {
    it("asks for the address's filters, appends the older page the button asks for and counts the last page by the games shown", async () => {
        const fetchMock = answerHistory(
            { games: [VIEWER_GAME], next_before: "g1", total: 2 },
            { games: [{ ...VIEWER_GAME, game_id: "g0" }], next_before: null, total: 3 },
        );

        const host = mountHistory("https://ronin.test/history?scope=all&tournament=1");
        await settled();
        expect(host.querySelector(".lobby-table-count")?.textContent).toBe("1 of 2 games");
        host.querySelector<HTMLButtonElement>(".games-more button")?.click();
        await settled();

        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
            "/api/lobby/history?scope=all&tournament=1",
            "/api/lobby/history?scope=all&tournament=1&before=g1",
        ]);
        expect(host.querySelectorAll(".games-card")).toHaveLength(2);
        expect(host.querySelector(".lobby-table-count")?.textContent).toBe("2 games");
        expect(host.querySelector(".games-more")).toBeNull();
    });

    it("navigates to the address the player search, the type or the tournament switch asks for, a typed name matching any part", () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(() => new Promise(() => {})),
        );
        const navigate = vi.fn();

        const host = mountHistory(
            "https://ronin.test/history?type=tonpusen&tournament=1&player=bob&exact=1",
            navigate,
        );
        const { input, select, tournamentSwitch } = filterControls(host);
        input.value = "  Alice ";
        input.form?.requestSubmit();
        select.value = "";
        select.dispatchEvent(new Event("change"));
        tournamentSwitch.click();

        expect(navigate.mock.calls).toEqual([
            ["/history?type=tonpusen&tournament=1&player=Alice"],
            ["/history?tournament=1&player=bob&exact=1"],
            ["/history?type=tonpusen&player=bob&exact=1"],
        ]);
    });
});
