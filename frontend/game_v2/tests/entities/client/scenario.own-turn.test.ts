import { describe, expect, it } from "vitest";

import { ANCHOR, OWN_TURN, discardAt, runClean, stateAt } from "#tests/fixtures/scenario-runs";
import { branchAfter, loadSeatScenario, receivedPayload } from "#tests/fixtures/seat-transcripts";
import { type LiveClient, decisionOf, roundConfirmOf } from "@/entities/client";
import { tableStateToDisplayState } from "@/entities/table";
import { CALL_TYPE, WIRE_KEY, buildDiscardAction } from "@/shared/protocol";

const FIRST_TURN_WIN_DEALER = loadSeatScenario("first_turn_win_seat_1");
const GAME_END_RECONNECT = loadSeatScenario("game_end_reconnect_seat_1");
const ALICE_VIEW = { bottomSeat: 1, reveal: "bottom" } as const;

describe("stepGameClient - generated own turn", () => {
    const { scenario, transcript } = OWN_TURN;

    it("drops the turn with the socket, and the draw re-sent after the takeover keeps its deadline", () => {
        const run = runClean(scenario);
        const dropped = stateAt(scenario, run, "dropped");
        const resent = stateAt(scenario, run, "draw re-sent");
        const [, alice] = resent.table.players;

        expect(decisionOf(dropped)).toBeNull();
        expect(dropped.session?.status).toBe("awaiting_retry");
        expect(decisionOf(stateAt(scenario, run, "reconnected"))).toBeNull();
        expect(decisionOf(resent)).toMatchObject({
            deadline: 3000 + (5 + 20) * 1000,
            openedAt: 4500,
            status: { kind: "open" },
            waitId: receivedPayload(transcript, "draw re-sent")[WIRE_KEY.WAIT_ID],
        });
        expect(decisionOf(resent)?.offers).toEqual(
            decisionOf(stateAt(scenario, run, "first draw"))?.offers,
        );
        expect(alice.tiles).toHaveLength(14);
        expect(alice.drawnTileId).toBe(3);
        expect(resent.table.tilesRemaining).toBe(68);
    });

    it("declares the closed kan, and the rinshan draw opens the next turn on its own wait", () => {
        const run = runClean(scenario);
        const rinshan = stateAt(scenario, run, "rinshan");
        const [, alice] = rinshan.table.players;

        expect(decisionOf(rinshan)).toMatchObject({
            offers: [{ kind: "riichi", tileId: 120 }],
            waitId: receivedPayload(transcript, "rinshan")[WIRE_KEY.WAIT_ID],
        });
        expect(alice.melds.map((meld) => [meld.meldType, meld.tileIds])).toEqual([
            ["closed_kan", [0, 1, 2, 3]],
        ]);
        expect(alice.tiles).toHaveLength(11);
        expect(alice.drawnTileId).toBe(120);
        expect(rinshan.table.tilesRemaining).toBe(67);
    });

    it("offers only ron on a ron prompt in riichi, and passing it leaves the seat furiten", () => {
        const run = runClean(scenario);

        expect(decisionOf(stateAt(scenario, run, "ron prompt"))).toMatchObject({
            callType: CALL_TYPE.RON,
            fromSeat: 2,
            offers: [{ kind: "ron" }],
            tileId: 92,
        });
        expect(stateAt(scenario, run, "ron prompt").table.players[1].isRiichi).toBe(true);
        expect(stateAt(scenario, run, "passed").furiten).toBe(false);
        expect(stateAt(scenario, run, "furiten").furiten).toBe(true);
    });

    it("in riichi takes only the drawn tile as the turn's discard", () => {
        const riichiTurn = branchAfter(scenario, "tsumo draw", [
            { event: discardAt(14_000, 40), label: "not the drawn tile" },
            {
                effects: [{ message: buildDiscardAction(104, 5), type: "send" }],
                event: discardAt(14_250, 104),
            },
        ]);
        const run = runClean(riichiTurn);

        expect(decisionOf(stateAt(riichiTurn, run, "not the drawn tile"))).toBe(
            decisionOf(stateAt(riichiTurn, run, "tsumo draw")),
        );
    });

    it("settles the tsumo at the round end and owes its confirm, counted down, until the player presses OK", () => {
        const run = runClean(scenario);
        const roundEnd = stateAt(scenario, run, "round end");

        expect(decisionOf(stateAt(scenario, run, "tsumo draw"))?.offers).toEqual([
            { kind: "tsumo" },
        ]);
        expect(decisionOf(roundEnd)).toBeNull();
        expect(roundEnd.table.roundEndResult?.winners.map((winner) => winner.seat)).toEqual([1]);
        expect(roundEnd.table.players.map((player) => player.score)).toEqual([
            21_100, 32_900, 23_000, 23_000,
        ]);
        const waitId = receivedPayload(transcript, "round end")[WIRE_KEY.WAIT_ID];
        expect(roundConfirmOf(roundEnd)).toEqual({
            deadline: 15_000 + 10_000,
            kind: "owed",
            waitId,
        });
        expect(roundConfirmOf(stateAt(scenario, run, "confirmed"))).toEqual({
            deadline: 25_000,
            kind: "sent",
            waitId,
        });
        expect(roundConfirmOf(stateAt(scenario, run, "next round"))).toBeNull();
    });

    it("deals the next round to the winner as dealer, furiten cleared and the bank restored to 20 seconds", () => {
        const run = runClean(scenario);
        const nextRound = stateAt(scenario, run, "next round");

        expect(nextRound.table.dealerSeat).toBe(1);
        expect(nextRound.furiten).toBe(false);
        expect(tableStateToDisplayState(nextRound.table, ALICE_VIEW)?.center.roundDisplay).toBe(
            "East 2",
        );
        expect(nextRound.table.players[1].tiles).toEqual(
            receivedPayload(transcript, "next round")[WIRE_KEY.MY_TILES],
        );
        expect(decisionOf(stateAt(scenario, run, "dealer draw"))?.deadline).toBe(
            16_000 + (5 + 20) * 1000,
        );
    });
});

describe("stepGameClient - generated first turns", () => {
    const KYUUSHU = { offer: { kind: "kyuushu" }, type: "choose" } as const;

    /** Each seat's river as its tiles' ids, and the open decision's offers. */
    function firstTurnAt(state: LiveClient): {
        readonly rivers: (number | undefined)[][];
        readonly offers: unknown;
    } {
        return {
            offers: decisionOf(state)?.offers,
            rivers: state.table.players.map((player) =>
                player.discards.map((discard) => discard.tileId),
            ),
        };
    }

    it("offers kyuushu alone on the first draw and sends it once: pressed again before the round end, nothing", () => {
        const { scenario } = GAME_END_RECONNECT;
        const twice = branchAfter(scenario, "kyuushu chosen", [
            { event: { at: 5000, intent: KYUUSHU, kind: "intent" }, label: "kyuushu again" },
        ]);
        const run = runClean(twice);
        const submitted = {
            at: 5000,
            bySwitch: null,
            intent: KYUUSHU,
            kind: "submitted",
        };

        expect(firstTurnAt(stateAt(twice, run, "first draw"))).toEqual({
            offers: [{ kind: "kyuushu" }],
            rivers: [[124], [], [], []],
        });
        expect(decisionOf(stateAt(twice, run, "kyuushu chosen"))?.status).toEqual(submitted);
        expect(decisionOf(stateAt(twice, run, "kyuushu again"))?.status).toEqual(submitted);
    });

    it("tenhou: the dealer's first draw offers tsumo over empty rivers, and the win takes 16,000 from each seat", () => {
        const { scenario } = FIRST_TURN_WIN_DEALER;
        const run = runClean(scenario);

        const { offers, rivers } = firstTurnAt(stateAt(scenario, run, "tenhou draw"));
        const roundEnd = stateAt(scenario, run, "round end");

        expect(rivers).toEqual([[], [], [], []]);
        expect(offers).toContainEqual({ kind: "tsumo" });
        expect(roundEnd.table.roundEndResult?.winners.map((winner) => winner.seat)).toEqual([1]);
        expect(roundEnd.table.players.map((player) => player.score)).toEqual([
            1000, 65_000, 1000, 33_000,
        ]);
    });
});

describe("stepGameClient - generated anchor", () => {
    const { scenario, transcript } = ANCHOR;
    const SIX_PIN = 56;
    const CHUN_PON = [["pon", [132, 133, 134]]];
    const BOB_IN_RIICHI = [false, false, false, true];

    it("own turn: East 2 dealt from the staged wall, the tenth draw opens a plain turn, nine discards a seat", () => {
        const run = runClean(scenario);
        const dealt = stateAt(scenario, run, "east 2 dealt");
        const turn = stateAt(scenario, run, "own turn");
        const { players } = turn.table;

        expect(dealt.table.players[1].tiles).toEqual(
            receivedPayload(transcript, "east 2 dealt")[WIRE_KEY.MY_TILES],
        );
        expect(dealt.table.dealerSeat).toBe(1);
        expect(dealt.table.players.map((player) => player.score)).toEqual([
            23_000, 25_000, 25_000, 27_000,
        ]);
        expect(tableStateToDisplayState(turn.table, ALICE_VIEW)?.center.roundDisplay).toBe(
            "East 2",
        );
        expect(turn.viewerSeat).toBe(1);
        expect(players.map((player) => player.discards.length)).toEqual([9, 9, 9, 9]);
        expect(players[2].melds.map((meld) => [meld.meldType, meld.tileIds])).toEqual(CHUN_PON);
        expect(players.map((player) => player.isRiichi)).toEqual(BOB_IN_RIICHI);
        expect(players[1].melds).toEqual([]);
        expect(turn.now).toBe(20_000);
        expect(players[1].drawnTileId).toBe(SIX_PIN);
        expect(decisionOf(turn)).toMatchObject({
            baseDeadline: 20_000 + 5000,
            deadline: 20_000 + (5 + 20) * 1000,
            kind: "turn",
            offers: [],
            waitId: receivedPayload(transcript, "own turn")[WIRE_KEY.WAIT_ID],
        });
    });
});
