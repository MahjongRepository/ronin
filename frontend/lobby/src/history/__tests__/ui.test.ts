import { afterEach, describe, expect, it, vi } from "vitest";

import { mountHistoryView } from "@/history";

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

describe("mountHistoryView", () => {
    it("asks for the address's filters, appends the older page the button asks for and counts the last page by the games shown", async () => {
        const fetchMock = answerHistory(
            { games: [VIEWER_GAME], next_before: "g1", total: 2 },
            { games: [{ ...VIEWER_GAME, game_id: "g0" }], next_before: null, total: 3 },
        );

        const host = mountHistory("https://ronin.test/games?scope=all&tournament=1");
        await settled();
        expect(host.querySelector(".lobby-table-count")?.textContent).toBe("1 of 2 games");
        host.querySelector<HTMLButtonElement>(".games-more button")?.click();
        await settled();

        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
            "/api/lobby/history?scope=all&tournament=1",
            "/api/lobby/history?scope=all&tournament=1&before=g1",
        ]);
        expect(
            [...host.querySelectorAll(".games-card")].map((card) =>
                [...card.querySelectorAll(".games-pts")].map((points) => points.textContent),
            ),
        ).toEqual([
            ["+52.3", "-15.0"],
            ["+52.3", "-15.0"],
        ]);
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
            "https://ronin.test/games?type=tonpusen&tournament=1&player=bob&exact=1",
            navigate,
        );
        const { input, select, tournamentSwitch } = filterControls(host);
        input.value = "  Alice ";
        input.form?.requestSubmit();
        select.value = "";
        select.dispatchEvent(new Event("change"));
        tournamentSwitch.click();

        expect(navigate.mock.calls).toEqual([
            ["/games?type=tonpusen&tournament=1&player=Alice"],
            ["/games?tournament=1&player=bob&exact=1"],
            ["/games?type=tonpusen&player=bob&exact=1"],
        ]);
    });
});
