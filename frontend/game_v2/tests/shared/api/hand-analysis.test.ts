import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchHandAnalysis } from "@/shared/api";

const ONE_HONOR_ACCEPTANCE = {
    improving: [{ irregular: false, left: 3, tile: "1z" }],
    kinds: 1,
    shanten: 0,
    tiles: 3,
};

const COMPLETE_PAIR_DISCARDS = {
    discards: [
        {
            discard: "1z",
            improving: [{ irregular: false, left: 2, tile: "1z" }],
            kinds: 1,
            shanten: 0,
            tiles: 2,
        },
    ],
    shanten: -1,
};

function answer(status: number, body: unknown): void {
    vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(Response.json(body, { status }))),
    );
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("fetchHandAnalysis", () => {
    it("reads a 3n+1 hand's draws and a 3n+2 hand's discards as the game server's contract writes them", async () => {
        answer(200, { all: ONE_HONOR_ACCEPTANCE, hand: ["1z"], regular: ONE_HONOR_ACCEPTANCE });
        const draws = { ...ONE_HONOR_ACCEPTANCE, kind: "draws" };

        await expect(fetchHandAnalysis("1z", new AbortController().signal)).resolves.toEqual({
            analysis: { all: draws, hand: ["1z"], regular: draws },
            ok: true,
        });

        answer(200, {
            all: COMPLETE_PAIR_DISCARDS,
            hand: ["1z", "1z"],
            regular: COMPLETE_PAIR_DISCARDS,
        });
        const discards = { ...COMPLETE_PAIR_DISCARDS, kind: "discards" };

        await expect(fetchHandAnalysis("11z", new AbortController().signal)).resolves.toEqual({
            analysis: { all: discards, hand: ["1z", "1z"], regular: discards },
            ok: true,
        });
    });
});
