import { afterEach, describe, expect, test } from "vitest";

import { loadEngineReplay } from "#tests/fixtures/replays";
import { type GameEndResult, type TableState } from "@/entities/table";
import { type GameEndDisplayState, gameEndDisplay } from "@/entities/table/lib/game-end-display";

function endTable(name: string): TableState {
    const table = loadEngineReplay(name).tables.at(-1);
    if (table === undefined) {
        throw new Error(`${name} holds no table`);
    }
    return table;
}

function endOf(table: TableState): GameEndResult {
    const end = table.gameEndResult;
    if (end === null) {
        throw new Error("the table holds no game end");
    }
    return end;
}

function shownEnd(table: TableState, viewerSeat: number | null = null): GameEndDisplayState {
    const display = gameEndDisplay(table, viewerSeat);
    if (display === null) {
        throw new Error("the table shows no game end");
    }
    return display;
}

describe("gameEndDisplay", () => {
    afterEach(() => {
        document.documentElement.lang = "";
    });

    test("ranks the seats as the server placed them, with the score, the uma/oka result and the viewer", () => {
        const display = shownEnd(endTable("leftover_riichi"), 1);

        expect(
            display.seats.map((seat) => [seat.placement, seat.score, seat.result, seat.isViewer]),
        ).toEqual([
            ["1st", "51,500", "+61.5", false],
            ["2nd", "25,500", "+5.5", true],
            ["3rd", "23,500", "−16.5", false],
            ["4th", "−500", "−50.5", false],
        ]);
        document.documentElement.lang = "ru";
        expect(shownEnd(endTable("leftover_riichi"), 1).seats.map((seat) => seat.result)).toEqual([
            "+61,5",
            "+5,5",
            "−16,5",
            "−50,5",
        ]);
    });

    test("names a place two seats share once for each, as the server ranked them", () => {
        const table = endTable("leftover_riichi");
        const end = endOf(table);
        const tied = {
            ...table,
            gameEndResult: {
                ...end,
                standings: end.standings.map((standing, index) =>
                    index === 1 ? { ...standing, place: 1 } : standing,
                ),
            },
        };

        expect(shownEnd(tied).seats.map((seat) => seat.placement)).toEqual([
            "1st",
            "1st",
            "3rd",
            "4th",
        ]);
    });
});
