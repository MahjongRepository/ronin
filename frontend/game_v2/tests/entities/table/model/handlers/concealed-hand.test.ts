import { assert, describe, expect, test } from "vitest";

import {
    makeClosedKanEvent,
    makeDiscardEvent,
    makeDrawNoticeEvent,
    makeGameStartedEvent,
    makeRiichiDeclaredEvent,
    makeRoundStartedEvent,
    makeTsumoRoundEnd,
} from "#tests/fixtures/events";
import { handTiles } from "#tests/fixtures/hands";
import { isFuriten } from "@/entities/table/lib/furiten";
import { settledWaits } from "@/entities/table/lib/seat-waits";
import { applyEvent } from "@/entities/table/model/apply-event";
import { createInitialTableState } from "@/entities/table/model/initial-state";
import { type TableEvent } from "@/entities/table/model/types";
import { FOUR_PLAYER, type GameMode, SANMA } from "@/shared/game-mode";

const DECLARER = 0;
const CLOSED_HAND = handTiles("123p456p23789s11z");
const CLOSED_HAND_BESIDE_A_KAN = handTiles("456p23789s11z");
const [PASSED_WAIT, WINNING_TILE] = handTiles("44s");
const [NORTH] = handTiles("4z");
const [FIRST_DISCARD, NEXT_DISCARD] = handTiles("22z");
const RIICHI = makeRiichiDeclaredEvent({ seat: DECLARER });
const NUKI: TableEvent = { seat: DECLARER, tileId: NORTH, type: "nuki" };
const CLOSED_KAN = makeClosedKanEvent({ callerSeat: DECLARER, tileIds: handTiles("9999p") });

function evenScores({ seatCount }: GameMode, score: number): Record<string, number> {
    return Object.fromEntries(
        Array.from({ length: seatCount }, (_unused, seat) => [String(seat), score]),
    );
}

function concealedDeal(mode: GameMode): TableEvent[] {
    const { players } = makeGameStartedEvent();
    return [
        makeGameStartedEvent({ mode, players: players.slice(0, mode.seatCount) }),
        makeRoundStartedEvent({
            players: Object.entries(evenScores(mode, 25_000)).map(([seat, score]) => ({
                score,
                seat: Number(seat),
                tiles: null,
            })),
        }),
    ];
}

interface PassedWait {
    readonly declaration: readonly TableEvent[];
    readonly mode: GameMode;
    readonly ownMoves: readonly TableEvent[];
    readonly shown: readonly number[];
}

function revealedFuriten({ declaration, mode, ownMoves, shown }: PassedWait): boolean {
    const events: readonly TableEvent[] = [
        ...concealedDeal(mode),
        makeDrawNoticeEvent(DECLARER),
        makeDiscardEvent({ seat: DECLARER, tileId: FIRST_DISCARD }),
        ...declaration,
        makeDrawNoticeEvent(1),
        makeDiscardEvent({ seat: 1, tileId: NEXT_DISCARD }),
        makeDrawNoticeEvent(2),
        makeDiscardEvent({ seat: 2, tileId: PASSED_WAIT }),
        makeDrawNoticeEvent(DECLARER),
        ...ownMoves.flatMap((move) => [move, makeDrawNoticeEvent(DECLARER)]),
        makeTsumoRoundEnd({
            closedTiles: [...shown],
            scoreChanges: evenScores(mode, 0),
            scores: evenScores(mode, 25_000),
            winnerSeat: DECLARER,
            winningTile: WINNING_TILE,
        }),
    ];
    const { players } = events.reduce(applyEvent, createInitialTableState());
    const declarer = players.find(({ seat }) => seat === DECLARER);
    assert(declarer);
    return isFuriten(settledWaits(declarer), declarer);
}

describe("a concealed hand's passed tiles", () => {
    test.each([
        { mode: FOUR_PLAYER, ownMoves: [CLOSED_KAN], shown: CLOSED_HAND_BESIDE_A_KAN },
        { mode: SANMA, ownMoves: [NUKI], shown: CLOSED_HAND },
        { mode: SANMA, ownMoves: [NUKI, CLOSED_KAN], shown: CLOSED_HAND_BESIDE_A_KAN },
    ])(
        "stay with a hand in riichi, whose waits its own $ownMoves.length move(s) at a table of $mode.id never change",
        ({ mode, ownMoves, shown }) => {
            expect(revealedFuriten({ declaration: [RIICHI], mode, ownMoves, shown })).toBe(true);
        },
    );

    test("go with a hand out of riichi, whose waits a nuki may have changed", () => {
        expect(
            revealedFuriten({
                declaration: [],
                mode: SANMA,
                ownMoves: [NUKI],
                shown: CLOSED_HAND,
            }),
        ).toBe(false);
    });
});
