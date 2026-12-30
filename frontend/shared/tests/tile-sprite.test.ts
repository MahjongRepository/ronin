import { followTileSprite } from "@ronin/shared/tile-sprite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SPRITE = '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="tile-1m"></symbol></svg>';

describe("followTileSprite", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("draws the faces on an open page once a lost connection is back", async () => {
        const answers = [
            (): Promise<Response> => Promise.reject(new Error("offline")),
            (): Promise<Response> => Promise.resolve(new Response(SPRITE)),
        ];
        vi.stubGlobal(
            "fetch",
            vi.fn(() => answers.shift()?.()),
        );
        const stop = followTileSprite();
        await vi.advanceTimersByTimeAsync(2000);
        expect(document.querySelectorAll("#tile-sprite symbol")).toHaveLength(1);
        stop();
    });
});
