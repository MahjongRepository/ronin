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
    return Promise.resolve(Response.json({ categories: [], is_bot: false, username: "50%" }));
}

function startedRouter(): Router {
    const host = document.createElement("main");
    document.body.append(host);
    const router = startRouter(
        host,
        lobbyRoutes({
            navigate: (url, options) => router.navigate(url, options),
            sessionSeed: () => null,
            setLanguage: () => {},
        }),
        () => {},
    );
    return router;
}

describe("lobbyRoutes", () => {
    it("asks for the stats of a player whose name holds a percent sign under that exact name", async () => {
        const fetchMock = vi.fn(playerStatsFetch);
        vi.stubGlobal("fetch", fetchMock);
        history.replaceState(null, "", "/stats/players/50%25");

        startedRouter();

        await vi.waitFor(() => {
            expect(document.querySelector(".stats-player-header h2")?.textContent).toBe("50%");
        });
        expect(fetchMock).toHaveBeenCalledWith("/api/lobby/stats/players/50%25", expect.anything());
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
});
