import { afterEach, describe, expect, it, vi } from "vitest";

import { mountHistoryView } from "@/history";

const VIEWER_GAME = {
    ai_review_url: "/api/replays/g1/tenhou.json",
    duration_seconds: 2700,
    end_reason: "completed",
    game_id: "g1",
    game_type: "hanchan",
    num_rounds_played: 8,
    players: [
        {
            final_score: 523,
            is_viewer: false,
            is_winner: true,
            name: "Winner",
            place: 1,
            score: 40_000,
        },
        {
            final_score: -150,
            is_viewer: true,
            is_winner: false,
            name: "dev",
            place: 2,
            score: 20_000,
        },
    ],
    ranked: false,
    replay_url: "/play/history/g1",
    started_at: "2026-10-24T03:09:00+00:00",
    tournament: null,
    turbo: false,
    viewer_replay_url: "/play/history/g1?seat=1",
    wind: "南",
};

const SANMA_GAME = {
    ...VIEWER_GAME,
    ai_review_url: "/api/replays/g3/tenhou.json",
    game_id: "g3",
    game_type: "sanma_hanchan",
    turbo: true,
};

function mountHistory(address: string, navigate: (url: string) => void = () => {}): HTMLElement {
    return mountHistoryWithView(address, navigate).host;
}

function mountHistoryWithView(
    address: string,
    navigate: (url: string) => void = () => {},
): { host: HTMLElement; view: ReturnType<typeof mountHistoryView> } {
    const host = document.createElement("main");
    document.body.append(host);
    return { host, view: mountHistoryView(host, new URL(address), { navigate }) };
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
    anyMode: HTMLButtonElement;
    rankedSwitch: HTMLButtonElement;
    tournamentSwitch: HTMLButtonElement;
} {
    const input = host.querySelector<HTMLInputElement>(".games-search input");
    const anyMode = host.querySelector<HTMLButtonElement>(".mode-switch button");
    const [rankedSwitch, tournamentSwitch] =
        host.querySelectorAll<HTMLButtonElement>(".games-switch");
    if (
        input === null ||
        anyMode === null ||
        rankedSwitch === undefined ||
        tournamentSwitch === undefined
    ) {
        throw new Error("history filters not drawn");
    }
    return { anyMode, input, rankedSwitch, tournamentSwitch };
}

function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function copyStatuses(host: HTMLElement): (string | null)[] {
    return [...host.querySelectorAll(".games-copy-status")].map((status) => status.textContent);
}

afterEach(() => {
    document.body.replaceChildren();
    document.documentElement.lang = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe("mountHistoryView", () => {
    it("asks for the address's filters, appends the older page the button asks for and counts the last page by the games shown", async () => {
        const fetchMock = answerHistory(
            { games: [VIEWER_GAME], next_before: "g1", scope_total: 2, total: 2 },
            {
                games: [{ ...VIEWER_GAME, game_id: "g0" }],
                next_before: null,
                scope_total: 3,
                total: 3,
            },
        );

        const host = mountHistory("https://ronin.test/games?scope=all");
        await settled();
        expect(host.querySelector(".lobby-table-count")?.textContent).toBe("1 of 2 games");
        host.querySelector<HTMLButtonElement>(".games-more button")?.click();
        await settled();

        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
            "/api/lobby/history?scope=all",
            "/api/lobby/history?scope=all&before=g1",
        ]);
        expect(
            [...host.querySelectorAll(".games-card")].map((card) =>
                [...card.querySelectorAll(".games-pts")].map((points) => points.textContent),
            ),
        ).toEqual([
            ["+52.3", "−15.0"],
            ["+52.3", "−15.0"],
        ]);
        expect(host.querySelector(".lobby-table-count")?.textContent).toBe("2 games");
        expect(host.querySelector(".games-more")).toBeNull();
    });

    it("counts every match of the filters its games were asked with out of the whole scope, also when all match and while others load", async () => {
        answerHistory({ games: [VIEWER_GAME], next_before: "g1", scope_total: 2, total: 2 });
        const { host, view } = mountHistoryWithView("https://ronin.test/games?type=hanchan");
        await settled();
        expect(host.querySelector(".lobby-table-count")?.textContent).toBe("2 of 2 games");

        vi.stubGlobal(
            "fetch",
            vi.fn(() => new Promise(() => {})),
        );
        view.update?.(new URL("https://ronin.test/games"));

        expect(host.querySelector(".lobby-table-count .late-loading-label")?.textContent).toBe(
            "2 of 2 games",
        );
    });

    it("shows a four-player and a turbo sanma game together, both with the AI review and only the turbo one marked", async () => {
        answerHistory({
            games: [VIEWER_GAME, SANMA_GAME],
            next_before: null,
            scope_total: 2,
            total: 2,
        });

        const host = mountHistory("https://ronin.test/games");
        await settled();

        expect(
            [...host.querySelectorAll(".games-card")].map((card) => [
                card.querySelector(".games-type")?.textContent.replace(/\s+/gu, " ").trim(),
                card.querySelector(".games-copy-btn") !== null,
                card.querySelector(".game-badge") !== null,
            ]),
        ).toEqual([
            ["Hanchan", true, false],
            ["Hanchan", true, true],
        ]);
    });

    it("navigates to the address the player search, the type, the tournament or the ranked switch asks for, a typed name matching any part", () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(() => new Promise(() => {})),
        );
        const navigate = vi.fn();

        const host = mountHistory(
            "https://ronin.test/games?type=hanchan&tournament=1&player=bob&exact=1",
            navigate,
        );
        const { anyMode, input, rankedSwitch, tournamentSwitch } = filterControls(host);
        input.value = "  Alice ";
        input.form?.requestSubmit();
        anyMode.click();
        tournamentSwitch.click();
        rankedSwitch.click();

        expect(navigate.mock.calls).toEqual([
            ["/games?type=hanchan&tournament=1&player=Alice"],
            ["/games?tournament=1&player=bob&exact=1"],
            ["/games?type=hanchan&player=bob&exact=1"],
            ["/games?type=hanchan&ranked=1&player=bob&exact=1"],
        ]);
    });

    it("never asks for tournament games of a mode without tournaments, the newest choice winning", () => {
        const fetchMock = vi.fn((_path: string) => new Promise<Response>(() => {}));
        vi.stubGlobal("fetch", fetchMock);
        const navigate = vi.fn();

        const inTournaments = mountHistory("https://ronin.test/games?tournament=1", navigate);
        [...inTournaments.querySelectorAll<HTMLButtonElement>(".mode-switch button")]
            .find((button) => button.textContent.trim() === "3 players")
            ?.click();
        const inSanma = mountHistory(
            "https://ronin.test/games?type=sanma_hanchan&tournament=1",
            navigate,
        );
        filterControls(inSanma).tournamentSwitch.click();

        expect(fetchMock.mock.lastCall?.[0]).toBe("/api/lobby/history?type=sanma_hanchan");
        expect(navigate.mock.calls).toEqual([
            ["/games?type=sanma_hanchan"],
            ["/games?tournament=1"],
        ]);
    });

    it("keeps the shown games, inert, while new filters load and shows only the latest filters' answer", async () => {
        const answers: ((body: unknown) => void)[] = [];
        vi.stubGlobal(
            "fetch",
            vi.fn(
                () =>
                    new Promise<Response>((resolve) => {
                        answers.push((body) => {
                            resolve(Response.json(body));
                        });
                    }),
            ),
        );
        const { host, view } = mountHistoryWithView("https://ronin.test/games");
        answers[0]?.({ games: [VIEWER_GAME], next_before: null, scope_total: 1, total: 1 });
        await settled();

        view.update?.(new URL("https://ronin.test/games?scope=all"));
        view.update?.(new URL("https://ronin.test/games?scope=all&tournament=1"));
        expect(host.querySelector(".games-history")?.getAttribute("aria-busy")).toBe("true");
        expect(host.querySelector(".games-results")?.hasAttribute("inert")).toBe(true);
        expect(host.querySelectorAll(".games-card")).toHaveLength(1);
        answers[2]?.({ games: [], next_before: null, scope_total: 2, total: 0 });
        await settled();
        answers[1]?.({
            games: [VIEWER_GAME, { ...VIEWER_GAME, game_id: "g2" }],
            next_before: null,
            scope_total: 2,
            total: 2,
        });
        await settled();

        expect(host.querySelector(".games-history")?.getAttribute("aria-busy")).toBe("false");
        expect(host.querySelectorAll(".games-card")).toHaveLength(0);
        expect(host.querySelector(".lobby-empty")).not.toBeNull();
        expect(host.querySelector(".lobby-table-count")?.textContent).toBe("0 of 2 games");
        view.update?.(new URL("https://ronin.test/games?scope=all"));
        const outgoing = host.querySelector(".lobby-empty");
        expect(outgoing?.closest("[inert]")).not.toBeNull();
        expect(outgoing?.textContent).toContain("No games match these filters");
        expect(host.querySelector(".list-loading")).not.toBeNull();
        expect(host.querySelector(".lobby-table-count .late-loading-label")?.textContent).toBe(
            "0 of 2 games",
        );
        view.update?.(new URL("https://ronin.test/games?scope=all&type=hanchan"));
        expect(host.querySelector(".games-history")?.getAttribute("aria-busy")).toBe("true");
        expect(host.querySelector(".lobby-table-count .late-loading-label")?.textContent).toBe(
            "0 of 2 games",
        );
    });

    it("loads the same filters again after their load failed", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(Response.json({ error: "internal" }, { status: 500 }))
            .mockResolvedValueOnce(
                Response.json({
                    games: [VIEWER_GAME],
                    next_before: null,
                    scope_total: 1,
                    total: 1,
                }),
            );
        vi.stubGlobal("fetch", fetchMock);
        vi.spyOn(console, "error").mockImplementation(() => {});
        const { host, view } = mountHistoryWithView("https://ronin.test/games");
        await settled();
        expect(host.querySelector(".games-card")).toBeNull();

        view.update?.(new URL("https://ronin.test/games"));
        await settled();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(host.querySelectorAll(".games-card")).toHaveLength(1);
    });

    it("shows a copy's outcome for a while on the game it was copied for, through new filters that reorder the cards and a language switch", async () => {
        const second = {
            ...VIEWER_GAME,
            ai_review_url: "/api/replays/g2/tenhou.json",
            game_id: "g2",
        };
        const copies: (() => void)[] = [];
        vi.stubGlobal("ClipboardItem", vi.fn());
        vi.stubGlobal("navigator", {
            clipboard: {
                write: () =>
                    new Promise<void>((resolve) => {
                        copies.push(resolve);
                    }),
            },
        });
        const pages = [
            { games: [VIEWER_GAME, second], next_before: null, scope_total: 2, total: 2 },
            { games: [second, VIEWER_GAME], next_before: null, scope_total: 2, total: 2 },
        ];
        vi.stubGlobal(
            "fetch",
            vi.fn((path: string) =>
                Promise.resolve(
                    path.startsWith("/api/lobby/history")
                        ? Response.json(pages.shift())
                        : new Response("{}"),
                ),
            ),
        );
        const { host, view } = mountHistoryWithView("https://ronin.test/games");
        await settled();
        host.querySelector<HTMLButtonElement>(".games-copy-btn")?.click();
        view.update?.(new URL("https://ronin.test/games?scope=all"));
        await settled();
        vi.useFakeTimers();
        copies[0]?.();
        await vi.advanceTimersByTimeAsync(0);

        expect(copyStatuses(host)).toEqual(["", "Copied"]);
        document.documentElement.lang = "ru";
        view.rerender();
        expect(copyStatuses(host)).toEqual(["", "Скопировано"]);
        vi.runAllTimers();
        expect(copyStatuses(host)).toEqual(["", ""]);
    });
});
