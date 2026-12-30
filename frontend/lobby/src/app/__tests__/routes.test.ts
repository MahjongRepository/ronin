import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { type Router, startRouter } from "@ronin/shared/router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { lobbyRoutes } from "@/app/routes";

function signedOutFetch(path: string): Promise<Response> {
    if (path === "/api/lobby/session") {
        return Promise.resolve(Response.json({ user: null }));
    }
    return new Promise<Response>(() => {});
}

afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    history.replaceState(null, "", "/");
});

function playerStatsFetch(path: string): Promise<Response> {
    if (path === "/api/lobby/session") {
        return Promise.resolve(
            Response.json({ user: { character: 1, is_guest: false, username: "dev" } }),
        );
    }
    const medals = { bronze: 0, gold: 0, silver: 0 };
    return Promise.resolve(
        Response.json({ categories: [], is_bot: false, medals, ranks: [], username: "50%" }),
    );
}

function startedRouter(): Router {
    const host = document.createElement("main");
    document.body.append(host);
    const router = startRouter(
        host,
        lobbyRoutes({
            navigate: (url, options) => router.navigate(url, options),
            onAchievementsChanged: () => {},
            sessionSeed: () => null,
            setLanguage: () => {},
        }),
        () => {},
    );
    return router;
}

describe("lobbyRoutes", () => {
    it("asks for the stats of a player whose name holds a percent sign under that exact name, with one session request", async () => {
        const fetchMock = vi.fn(playerStatsFetch);
        vi.stubGlobal("fetch", fetchMock);
        history.replaceState(null, "", "/stats/players/50%25");

        startedRouter();

        await vi.waitFor(() => {
            expect(document.querySelector(".stats-player-header h2")?.textContent).toBe("50%");
        });
        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
            "/api/lobby/session",
            "/api/lobby/stats/players/50%25",
        ]);
    });

    it("opens a player's own achievements, category kept, at the bare achievements address with one session request", async () => {
        const fetchMock = vi.fn(playerStatsFetch);
        vi.stubGlobal("fetch", fetchMock);
        vi.spyOn(console, "error").mockImplementation(() => {});
        history.replaceState(null, "", "/achievements?category=2");

        startedRouter();

        await vi.waitFor(() => {
            expect(window.location.pathname + window.location.search).toBe(
                "/stats/players/dev/achievements?category=2",
            );
        });
        await vi.waitFor(() => {
            expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
                "/api/lobby/session",
                "/api/lobby/stats/players/dev/achievements",
            ]);
        });
    });

    it("asks for no player's achievements while they are turned off, and opens them once turned on", async () => {
        const fetchMock = vi.fn(playerStatsFetch);
        vi.stubGlobal("fetch", fetchMock);
        vi.spyOn(console, "error").mockImplementation(() => {});
        const setting = achievementSettingStore();
        setting.save({ newDot: true, shown: false });
        history.replaceState(null, "", "/stats/players/ken/achievements");
        const asked = "/api/lobby/stats/players/ken/achievements";

        const router = startedRouter();
        await vi.waitFor(() => {
            expect(document.querySelector('main a[href="/settings"]')).not.toBeNull();
        });
        expect(fetchMock).not.toHaveBeenCalledWith(asked, expect.anything());

        setting.save({ newDot: true, shown: true });
        router.rerender();
        await vi.waitFor(() => {
            expect(fetchMock).toHaveBeenCalledWith(asked, expect.anything());
        });
    });

    it("sends a signed-out internal navigation to settings to the login page with settings as next", async () => {
        vi.stubGlobal("fetch", vi.fn(signedOutFetch));
        history.replaceState(null, "", "/games");
        const router = startedRouter();

        router.navigate("/settings");

        await vi.waitFor(() => {
            expect(window.location.pathname + window.location.search).toBe(
                "/login?next=%2Fsettings",
            );
        });
    });

    it("moves between Learn pages without an empty page in between once Learn has loaded", async () => {
        vi.stubGlobal("fetch", vi.fn(signedOutFetch));
        history.replaceState(null, "", "/learn");
        const router = startedRouter();
        await vi.waitFor(() => {
            expect(document.querySelector('main a[href="/learn/basics"]')).not.toBeNull();
        });

        router.navigate("/learn/basics");

        expect(document.querySelector('main a[href="/learn/basics/how-to-win"]')).not.toBeNull();
    });
});
