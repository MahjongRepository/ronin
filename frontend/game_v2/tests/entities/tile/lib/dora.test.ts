import { expect, test } from "vitest";

import { doraFace } from "@/entities/tile";

test("an indicator names the next tile of its run, wrapping at each run's end", () => {
    const named = (["3m", "9p", "0s", "4z", "1z", "7z", "5z"] as const).map(doraFace);

    expect(named).toEqual(["4m", "1p", "6s", "1z", "2z", "5z", "6z"]);
});
