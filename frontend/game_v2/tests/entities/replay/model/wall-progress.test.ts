import { assert, describe, expect, it } from "vitest";

import { makeDrawEvent } from "#tests/fixtures/events";
import { loadEngineReplay } from "#tests/fixtures/replays";
import { type StepEvent } from "@/entities/replay";
import {
    type WallRound,
    type WallTileState,
    wallProgress,
} from "@/entities/replay/model/wall-progress";

function statesAt(round: WallRound, positions: readonly number[]): WallTileState[] {
    const tiles = wallProgress(round);
    return positions.map((position) => tiles[position].state);
}

function firstKanRound(): { readonly round: WallRound; readonly kanDraw: number } {
    const { events } = loadEngineReplay("kans");
    const dealt = events.findIndex(({ type }) => type === "round_started");
    const deal = events[dealt];
    assert(deal.type === "round_started" && deal.wall !== null);
    const eventsFromDeal = events.slice(dealt);
    const kan = eventsFromDeal.findIndex(
        (event) => event.type === "meld" && event.meldType.endsWith("kan"),
    );
    const kanDraw = eventsFromDeal.findIndex(({ type }, at) => at > kan && type === "draw");
    return {
        kanDraw,
        round: {
            dealerSeat: deal.dealerSeat,
            eventsFromDeal,
            seatCount: deal.players.length,
            wall: deal.wall,
        },
    };
}

describe("wallProgress", () => {
    it("deals each seat its recorded starting hand, from a dealer who is not seat 0", () => {
        const deal = loadEngineReplay("full_game").events.find(
            (event) => event.type === "round_started" && event.dealerSeat !== 0,
        );
        assert(deal?.type === "round_started" && deal.wall !== null);

        const tiles = wallProgress({
            dealerSeat: deal.dealerSeat,
            eventsFromDeal: [deal],
            seatCount: deal.players.length,
            wall: deal.wall,
        });

        const dealt = deal.players.map(({ seat }) =>
            tiles
                .filter(({ state }) => state.kind === "taken" && state.seat === seat)
                .map(({ tileId }) => tileId)
                .toSorted((first, second) => first - second),
        );
        expect(dealt).toEqual(deal.players.map(({ tiles: hand }) => hand));
    });

    it("gives the rinshan tile to the seat that drew it and retires the last live tile, neither before that draw", () => {
        const { kanDraw, round } = firstKanRound();
        const draw = round.eventsFromDeal[kanDraw];
        assert(draw.type === "draw");
        const firstRinshan = round.wall.length - 14;
        const watched = [firstRinshan, firstRinshan - 1];

        const before = { ...round, eventsFromDeal: round.eventsFromDeal.slice(0, kanDraw) };
        const after = { ...round, eventsFromDeal: round.eventsFromDeal.slice(0, kanDraw + 1) };

        expect(statesAt(before, watched)).toEqual([{ kind: "untouched" }, { kind: "untouched" }]);
        expect(statesAt(after, watched)).toEqual([
            { kind: "taken", seat: draw.seat },
            { kind: "retired" },
        ]);
    });

    it("gives sanma's fifth replacement draw the tile retired first, and retires one more", () => {
        const wall = Array.from({ length: 108 }, (_unused, position) => position);
        const replacementDraws: StepEvent[] = [94, 95, 96, 97, 93].map((tileId) =>
            makeDrawEvent({ seat: 2, tileId }),
        );

        const states = statesAt(
            { dealerSeat: 0, eventsFromDeal: replacementDraws, seatCount: 3, wall },
            [93, 92, 91, 90, 89, 88],
        );

        expect(states).toEqual([
            { kind: "taken", seat: 2 },
            { kind: "retired" },
            { kind: "retired" },
            { kind: "retired" },
            { kind: "retired" },
            { kind: "untouched" },
        ]);
    });
});
