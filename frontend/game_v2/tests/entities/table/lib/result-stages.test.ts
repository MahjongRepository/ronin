import { describe, expect, test } from "vitest";

import { resultStages } from "@/entities/table/lib/result-stages";

describe("resultStages", () => {
    test("rows follow each other at the step until a long list closes them up to land within the same span", () => {
        const short = resultStages(2);
        const long = resultStages(9);

        expect([short.rows, short.hanFu, short.value, short.count, short.ranks]).toEqual([
            [0, 150],
            300,
            450,
            750,
            1600,
        ]);
        expect([long.rows.at(-1), long.value, long.ranks]).toEqual([600, 900, 2050]);
    });
});
