import { describe, expect, it } from "vitest";

import { loaded, opened, script } from "#tests/fixtures/replay-page";
import { loadedReplayDisplay, screensDrawAlike } from "@/entities/replay";

describe("screensDrawAlike", () => {
    it("calls two screens alike only where they draw the same display: a hover counted by the hints redraws, a gesture, a hold or a hover without hints does not", () => {
        const start = opened("double_ron", "?round=0&step=2");
        const { replay, view } = start;
        const { stateIndex } = replay.navigation.stops[view.cursor.stop];
        const [tileId] = replay.tables[stateIndex].players[view.bottomSeat].tiles;
        const { screens } = script(start, [
            [{ kind: "hover_tile", tileId }, 0],
            [{ kind: "hover_tile", tileId: null }, 0],
            [{ kind: "toggle_hints" }, 0],
            [{ kind: "hover_tile", tileId }, 0],
            [{ deltaPx: 1, kind: "wheel" }, 10],
            [{ direction: "next", kind: "step_press", primary: true }, 20],
            [{ kind: "hold_pointer", over: false }, 30],
            [{ cancelled: false, kind: "hold_end" }, 40],
        ]);
        const pairs = screens.slice(1).map((next, index) => [screens[index], next] as const);
        const alike = pairs.filter(([shown, next]) => screensDrawAlike(shown, next));

        expect(pairs.map(([shown, next]) => screensDrawAlike(shown, next))).toEqual([
            false,
            false,
            true,
            true,
            false,
            true,
            true,
        ]);
        for (const [shown, next] of alike) {
            expect(loadedReplayDisplay(loaded(next))).toEqual(loadedReplayDisplay(loaded(shown)));
        }
    });
});
