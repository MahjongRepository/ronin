import { assert, describe, expect, test } from "vitest";

import {
    makeAddedKanEvent,
    makeDiscardEvent,
    makeDrawEvent,
    makeGameStartedEvent,
    makeMeldEvent,
    makeRiichiDeclaredEvent,
    makeRonRoundEnd,
    makeRoundStartedEvent,
} from "#tests/fixtures/events";
import { handTiles } from "#tests/fixtures/hands";
import { isFuriten } from "@/entities/table/lib/furiten";
import { settledWaits } from "@/entities/table/lib/seat-waits";
import { applyEvent } from "@/entities/table/model/apply-event";
import { createInitialTableState } from "@/entities/table/model/initial-state";
import { type TableEvent } from "@/entities/table/model/types";

const WAITER = 0;
const WAITER_HAND = handTiles("123m456p23789s11z");
const [WAIT, ...OTHER_WAITS] = handTiles("4444s");
const [ADDED_WAIT, ...PONNED_WITH] = OTHER_WAITS.toReversed();
const SAFE = handTiles("2223334445z");

const DEAL: readonly TableEvent[] = [
    makeGameStartedEvent(),
    makeRoundStartedEvent({
        players: [WAITER_HAND, PONNED_WITH, [], []].map((tiles, seat) => ({
            score: 25_000,
            seat,
            tiles: [...tiles],
        })),
    }),
];

function turn(seat: number, tileId: number): TableEvent[] {
    return [makeDrawEvent({ seat, tileId }), makeDiscardEvent({ seat, tileId })];
}

function pon(fromSeat: number): TableEvent {
    return makeMeldEvent({
        calledTileId: WAIT,
        callerSeat: 1,
        fromSeat,
        tileIds: [WAIT, ...PONNED_WITH],
    });
}

function furitenAfterEach(...moves: readonly (readonly TableEvent[])[]): boolean[] {
    let table = DEAL.reduce(applyEvent, createInitialTableState());
    return moves.map((events) => {
        table = events.reduce(applyEvent, table);
        const waiter = table.players.find(({ seat }) => seat === WAITER);
        assert(waiter);
        return isFuriten(settledWaits(waiter), waiter);
    });
}

describe("furiten", () => {
    test("lasts while a wait lies among the seat's own discards, a claimed one too", () => {
        expect(
            furitenAfterEach(
                turn(WAITER, SAFE[0]),
                turn(WAITER, WAIT),
                [pon(WAITER)],
                turn(WAITER, SAFE[1]),
            ),
        ).toEqual([false, true, true, true]);
    });

    test("starts once a winning tile has passed, drawn past or called, and ends with the seat's next discard", () => {
        const drawnPast = makeDrawEvent({ seat: 2, tileId: SAFE[0] });
        for (const passing of [drawnPast, pon(3)]) {
            expect(furitenAfterEach(turn(3, WAIT), [passing], turn(WAITER, SAFE[1]))).toEqual([
                false,
                true,
                false,
            ]);
        }
    });

    test("lasts through the seat's discards once in riichi", () => {
        expect(
            furitenAfterEach(
                [...turn(WAITER, SAFE[0]), makeRiichiDeclaredEvent({ seat: WAITER })],
                [...turn(3, WAIT), makeDrawEvent({ seat: 1, tileId: SAFE[1] })],
                turn(WAITER, SAFE[2]),
            ),
        ).toEqual([false, true, true]);
    });

    test("never holds for the seat that wins on the tile", () => {
        expect(
            furitenAfterEach(turn(1, WAIT), [makeRonRoundEnd({ loserSeat: 1, winningTile: WAIT })]),
        ).toEqual([false, false]);
    });

    test("starts with an added kan's tile only once the kan stands", () => {
        const addedKan = makeAddedKanEvent({
            addedTileId: ADDED_WAIT,
            calledTileId: WAIT,
            callerSeat: 1,
            fromSeat: 3,
            tileIds: [WAIT, ...PONNED_WITH, ADDED_WAIT],
        });
        expect(
            furitenAfterEach(
                [...turn(3, WAIT), pon(3), ...turn(WAITER, SAFE[0])],
                [makeDrawEvent({ seat: 1, tileId: ADDED_WAIT }), addedKan],
                [makeDrawEvent({ seat: 1, tileId: SAFE[1] })],
            ),
        ).toEqual([false, false, true]);
    });
});
