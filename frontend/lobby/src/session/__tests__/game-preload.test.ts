import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { settled } from "@/__tests__/test-helpers";

let answers: ((response: Response) => void)[] = [];
let requested: string[] = [];

beforeEach(() => {
    answers = [];
    requested = [];
    document.head.innerHTML =
        '<meta name="ronin-game-assets" content="/game/a.js /game/b.css /game/c.svg">';
    vi.resetModules();
    vi.stubGlobal("fetch", (url: string) => {
        requested.push(url);
        return new Promise<Response>((resolve) => answers.push(resolve));
    });
});

afterEach(() => {
    document.head.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("preloadGameOnce", () => {
    it("loads one file at a time, however often it is asked, and stops at a missing one", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const { preloadGameOnce } = await import("@/session");

        preloadGameOnce();
        preloadGameOnce();
        await settled();
        expect(requested).toEqual(["/game/a.js"]);

        answers[0]?.(new Response("code"));
        await settled();
        expect(requested).toEqual(["/game/a.js", "/game/b.css"]);

        answers[1]?.(new Response("", { status: 404 }));
        await settled();
        expect(requested).toEqual(["/game/a.js", "/game/b.css"]);
    });

    it("leaves a player who asked the browser to save data alone", async () => {
        vi.stubGlobal("navigator", { connection: { saveData: true } });
        const { preloadGameOnce } = await import("@/session");

        preloadGameOnce();
        await settled();

        expect(requested).toEqual([]);
    });
});
