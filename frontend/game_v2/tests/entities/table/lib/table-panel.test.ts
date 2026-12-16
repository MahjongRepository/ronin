import { assert, describe, expect, it } from "vitest";

import { loadEngineReplay } from "#tests/fixtures/replays";
import { type GamePhase, type TablePanelView, type TableState, tablePanel } from "@/entities/table";

const VIEW: TablePanelView = {
    bottomSeat: 0,
    overGameEnd: false,
    page: 0,
    resultPresentation: "settled",
    viewerSeat: null,
};

function tableIn(phase: GamePhase, replay: string): TableState {
    const table = loadEngineReplay(replay).tables.findLast(
        (candidate) => candidate.phase === phase && candidate.players.length > 0,
    );
    assert(table !== undefined, `no ${phase} table`);
    return table;
}

describe("tablePanel", () => {
    it("shows the game's end, or the last round's result over it while the view keeps it", () => {
        const ended = tableIn("game_ended", "pao");

        expect(tablePanel(ended, VIEW)?.kind).toBe("game_end");
        expect(tablePanel(ended, { ...VIEW, overGameEnd: true })?.kind).toBe("result");
    });
});
