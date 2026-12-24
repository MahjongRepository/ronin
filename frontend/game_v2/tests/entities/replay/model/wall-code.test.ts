import { createHash } from "node:crypto";

import { assert, describe, expect, it } from "vitest";

import { engineReplayBytes, readEngineReplay } from "#tests/fixtures/replays";
import { sanmaReplayBytes } from "#tests/fixtures/sanma";
import { wallCode } from "@/entities/replay";

const DEALS = [
    ["full_game", engineReplayBytes("full_game"), 272],
    ["sanma exhaustive_draw", sanmaReplayBytes("exhaustive_draw"), 216],
] as const;

describe("wallCode", () => {
    it.each(DEALS)(
        "hashes with the salt to the hash shown at the deal: %s",
        (name, content, length) => {
            const { tables } = readEngineReplay(name, content);
            const { hasAkadora, wall, wallHash, wallSalt } = tables[tables.length - 1];
            assert(wall !== null && wallSalt !== null);

            const code = wallCode(wall, hasAkadora);

            expect(code).toHaveLength(length);
            expect(createHash("sha256").update(`${code}${wallSalt}`).digest("hex")).toBe(wallHash);
        },
    );
});
