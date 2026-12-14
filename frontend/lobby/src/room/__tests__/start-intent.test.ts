import { afterEach, describe, expect, test } from "vitest";

import { saveStartIntent, takeStartIntent } from "@/room/start-intent";

describe("takeStartIntent", () => {
    afterEach(() => {
        sessionStorage.clear();
    });

    test("hands the saved level to its own room once, and drops an intent another room takes", () => {
        saveStartIntent("r1", "medium");
        const own = [takeStartIntent("r1"), takeStartIntent("r1")];
        saveStartIntent("r1", "hard");
        const other = [takeStartIntent("r2"), takeStartIntent("r1")];

        expect(own).toEqual(["medium", null]);
        expect(other).toEqual([null, null]);
    });
});
