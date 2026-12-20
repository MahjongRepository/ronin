import { assert, describe, expect, test } from "vitest";

import {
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
import { SANMA } from "@/shared/game-mode";

const DECLARER = 0;
const DECLARER_HAND = handTiles("123p456p23789s11z");
const [PASSED_WAIT, WINNING_TILE] = handTiles("44s");
const [NORTH] = handTiles("4z");
const [FIRST_DISCARD, NEXT_DISCARD] = handTiles("22z");

function concealedSanmaDeal(): TableEvent[] {
    const { players } = makeGameStartedEvent();
    const scores = { "0": 35_000, "1": 35_000, "2": 35_000 };
    return [
        makeGameStartedEvent({ mode: SANMA, players: players.slice(0, SANMA.seatCount) }),
        makeRoundStartedEvent({
            players: Object.entries(scores).map(([seat, score]) => ({
                score,
                seat: Number(seat),
                tiles: null,
            })),
        }),
    ];
}

function revealedFuritenAfterNuki(declaration: readonly TableEvent[]): boolean {
    const events: readonly TableEvent[] = [
        ...concealedSanmaDeal(),
        makeDrawNoticeEvent(DECLARER),
        makeDiscardEvent({ seat: DECLARER, tileId: FIRST_DISCARD }),
        ...declaration,
        makeDrawNoticeEvent(1),
        makeDiscardEvent({ seat: 1, tileId: NEXT_DISCARD }),
        makeDrawNoticeEvent(2),
        makeDiscardEvent({ seat: 2, tileId: PASSED_WAIT }),
        makeDrawNoticeEvent(DECLARER),
        { seat: DECLARER, tileId: NORTH, type: "nuki" },
        makeDrawNoticeEvent(DECLARER),
        makeTsumoRoundEnd({
            closedTiles: DECLARER_HAND,
            scoreChanges: { "0": 4000, "1": -2000, "2": -2000 },
            scores: { "0": 35_000, "1": 35_000, "2": 35_000 },
            winnerSeat: DECLARER,
            winningTile: WINNING_TILE,
        }),
    ];
    const { players } = events.reduce(applyEvent, createInitialTableState());
    const declarer = players.find(({ seat }) => seat === DECLARER);
    assert(declarer);
    return isFuriten(settledWaits(declarer), declarer);
}

describe("applyNuki - a concealed hand's passed tiles", () => {
    test("stay with a hand in riichi, whose waits a nuki never changes", () => {
        expect(revealedFuritenAfterNuki([makeRiichiDeclaredEvent({ seat: DECLARER })])).toBe(true);
    });

    test("go with a hand out of riichi, whose waits the nuki may have changed", () => {
        expect(revealedFuritenAfterNuki([])).toBe(false);
    });
});
