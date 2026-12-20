import { expect, test } from "vitest";

import { doraFaces } from "@/entities/tile";
import { FOUR_PLAYER, SANMA } from "@/shared/game-mode";

test("an indicator names the next tile of its run, wrapping at each run's end", () => {
    const indicators = ["3m", "9p", "0s", "4z", "1z", "7z", "5z"] as const;

    expect(doraFaces(indicators, FOUR_PLAYER)).toEqual(["4m", "1p", "6s", "1z", "2z", "5z", "6z"]);
});

test("a 1m indicator names 9m where the wall holds no 2m", () => {
    expect(doraFaces(["1m"], FOUR_PLAYER)).toEqual(["2m"]);
    expect(doraFaces(["1m"], SANMA)).toEqual(["9m"]);
});
