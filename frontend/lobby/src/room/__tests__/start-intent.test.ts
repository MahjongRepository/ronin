import { afterEach, describe, expect, test, vi } from "vitest";

import { saveStartIntent, takeStartIntent } from "@/room/start-intent";

function refuse(): never {
    throw new DOMException("refused", "SecurityError");
}

function withRefusedWrites<Result>(run: () => Result): Result {
    const kept = JSON.stringify({ level: "medium", roomId: "r1" });
    vi.stubGlobal("sessionStorage", { getItem: () => kept, removeItem: refuse, setItem: refuse });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    return run();
}

describe("takeStartIntent", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        sessionStorage.clear();
    });

    test("hands the saved level to its own room once, drops an intent another room takes, and gives none when storage is refused", () => {
        saveStartIntent("r1", "medium");
        const own = [takeStartIntent("r1"), takeStartIntent("r1")];
        saveStartIntent("r1", "hard");
        const other = [takeStartIntent("r2"), takeStartIntent("r1")];
        const refused = withRefusedWrites(() => {
            saveStartIntent("r1", "hard");
            return takeStartIntent("r1");
        });

        expect(own).toEqual(["medium", null]);
        expect(other).toEqual([null, null]);
        expect(refused).toBeNull();
    });
});
