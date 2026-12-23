import { describe, expect, it } from "vitest";

import { loadEngineReplay } from "#tests/fixtures/replays";
import { autoplayStep, buildNavigationIndex } from "@/entities/replay";
import { observedResultHold } from "@/entities/replay/model/replay-autoplay";

function loaded(name: string) {
    const replay = loadEngineReplay(name);
    return { ...replay, navigation: buildNavigationIndex(replay.events, replay.tables) };
}

describe("autoplayStep", () => {
    it("pauses on each page of a double ron's result and goes no further from the last", () => {
        const { navigation } = loaded("double_ron");

        expect(autoplayStep(navigation, { page: 0, stop: 9 })).toEqual({
            cursor: { page: 0, stop: 10 },
            pause: true,
        });
        expect(autoplayStep(navigation, { page: 0, stop: 10 })).toEqual({
            cursor: { page: 1, stop: 10 },
            pause: true,
        });
        expect(autoplayStep(navigation, { page: 1, stop: 10 })).toBeNull();
    });
});

describe("observedResultHold", () => {
    it("gives each winner of a double ron the time its page stages and a read, the second one without the panel's delay", () => {
        const { navigation } = loaded("double_ron");
        const holds = [0, 1].map((page) => observedResultHold(navigation, { page, stop: 10 }, 0));

        expect(holds).toEqual([
            { readUntil: 6200, turnsAt: 6500 },
            { readUntil: 4400, turnsAt: 5000 },
        ]);
    });
});
