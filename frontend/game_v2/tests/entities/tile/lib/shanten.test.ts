import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";

import { describe, expect, test } from "vitest";

import { handKinds, handTiles } from "#tests/fixtures/hands";
import { acceptedKinds, countKinds, shanten, waits } from "@/entities/tile";
import { FOUR_PLAYER, SANMA } from "@/shared/game-mode";

const REFERENCE = resolve(
    import.meta.dirname,
    "../../../../../../backend/game/internal/engine/internal/shanten/testdata/reference.txt.gz",
);
const NO_MELDS = countKinds([]);

function counts(notation: string): number[] {
    return countKinds(handTiles(notation));
}

describe("shanten", () => {
    test("matches the engine's reference hands", () => {
        const lines = gunzipSync(readFileSync(REFERENCE)).toString().trim().split("\n");
        const sampled = lines
            .filter((_line, index) => index % 10 === 0)
            .map((line) => {
                const [digits, lowest] = line.split(" ");
                return { closed: Array.from(digits, Number), line, lowest: Number(lowest) };
            })
            .filter(({ closed }) => closed.reduce((sum, count) => sum + count, 0) % 3 !== 0);

        const mismatched = sampled.filter(
            ({ closed, lowest }) => shanten(closed, NO_MELDS) !== lowest,
        );

        expect(sampled.length).toBeGreaterThan(1000);
        expect(mismatched.map(({ line }) => line)).toEqual([]);
    });
});

describe("a hand of sanma's wall", () => {
    test("never counts on the 2m and 3m a lone 1m would need", () => {
        const closed = counts("1m112z");
        const melded = counts("111m222333z");

        expect([shanten(closed, melded, FOUR_PLAYER), shanten(closed, melded, SANMA)]).toEqual([
            1, 2,
        ]);
        expect(acceptedKinds(counts("1m1s11z"), counts("111222333p"), SANMA)).toEqual(
            handKinds("1m123s1z"),
        );
    });
});

describe("waits", () => {
    test.each([
        { closed: "123456789m1255p", expected: "3p", melded: "", shape: "an edge wait" },
        { closed: "1199m1199p1199s1z", expected: "1z", melded: "", shape: "chiitoitsu" },
        {
            closed: "19m19p19s1234567z",
            expected: "19m19p19s1234567z",
            melded: "",
            shape: "a thirteen-sided kokushi",
        },
        { closed: "1111234567m888p", expected: "47m", melded: "", shape: "a held quad" },
        { closed: "123m234s5667778p", expected: "47p", melded: "", shape: "overlapping runs" },
        { closed: "123456m1p234s", expected: "1p", melded: "777z", shape: "an open hand" },
        { closed: "123456789m9p", expected: "", melded: "999p", shape: "karaten behind a pon" },
        {
            closed: "46m234567p77s",
            expected: "",
            melded: "5555m",
            shape: "karaten behind a closed kan",
        },
    ])("finds the waits of $shape", ({ closed, expected, melded }) => {
        expect(waits(counts(closed), counts(melded))).toEqual(handKinds(expected));
    });
});

describe("acceptedKinds", () => {
    test("finds every kind that takes a 1-shanten hand to tenpai", () => {
        expect(acceptedKinds(counts("12m56p"), counts("111z222z333z"))).toEqual(
            handKinds("123m4567p"),
        );
    });
});
