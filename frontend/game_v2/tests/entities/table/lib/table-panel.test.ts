import { assert, describe, expect, it } from "vitest";

import { loadEngineReplay } from "#tests/fixtures/replays";
import { type GamePhase, type TablePanelView, type TableState, tablePanel } from "@/entities/table";

const VIEW: TablePanelView = {
    bottomSeat: 0,
    overGameEnd: false,
    page: 0,
    resultPresentation: "settled",
    viewerFuriten: false,
    viewerSeat: null,
};

function tableIn(phase: GamePhase, replay: string): TableState {
    const table = loadEngineReplay(replay).tables.findLast(
        (candidate) => candidate.phase === phase && candidate.players.length > 0,
    );
    assert(table !== undefined, `no ${phase} table`);
    return table;
}

/** The viewer's shown hand's furiten at the round's draw, the viewer at `seat` with the server's flag set. */
function viewerHandFuriten(table: TableState, seat: number): boolean | undefined {
    const panel = tablePanel(table, { ...VIEW, viewerFuriten: true, viewerSeat: seat });
    assert(panel?.kind === "result" && panel.display.body.kind === "draw");
    const name = table.players.find((player) => player.seat === seat)?.name;
    return panel.display.body.hands.find((hand) => hand.name === name)?.isFuriten;
}

describe("tablePanel", () => {
    it("shows the game's end, or the last round's result over it while the view keeps it", () => {
        const ended = tableIn("game_ended", "pao");

        expect(tablePanel(ended, VIEW)?.kind).toBe("game_end");
        expect(tablePanel(ended, { ...VIEW, overGameEnd: true })?.kind).toBe("result");
    });

    it("trusts the viewer's furiten flag in riichi, except for the declarer the fourth riichi ended the round on", () => {
        const table = tableIn("round_ended", "four_riichi");
        const declarer = table.currentPlayerSeat;
        const earlier = (declarer + 1) % table.players.length;

        expect([viewerHandFuriten(table, declarer), viewerHandFuriten(table, earlier)]).toEqual([
            false,
            true,
        ]);
    });
});
