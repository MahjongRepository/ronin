import { describe, expect, it } from "vitest";

import { loadEngineReplay } from "#tests/fixtures/replays";
import { OBSERVE_RESULT_HOLD_MS, autoplayStep, buildNavigationIndex } from "@/entities/replay";
import { observeHeldUntil } from "@/entities/replay/model/replay-autoplay";
import { HELD_PANEL_DELAY_MS } from "@/entities/table";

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

describe("observeHeldUntil", () => {
    it("holds a result's first page past its panel's delay, a later page only the hold unless the board opened on it, and no other stop", () => {
        const { navigation } = loaded("double_ron");
        const at = 1000;
        const revealed = at + HELD_PANEL_DELAY_MS + OBSERVE_RESULT_HOLD_MS;

        expect(observeHeldUntil(navigation, { page: 0, stop: 10 }, { at, opened: false })).toBe(
            revealed,
        );
        expect(observeHeldUntil(navigation, { page: 1, stop: 10 }, { at, opened: false })).toBe(
            at + OBSERVE_RESULT_HOLD_MS,
        );
        expect(observeHeldUntil(navigation, { page: 1, stop: 10 }, { at, opened: true })).toBe(
            revealed,
        );
        expect(observeHeldUntil(navigation, { page: 0, stop: 9 }, { at, opened: true })).toBeNull();
    });
});
