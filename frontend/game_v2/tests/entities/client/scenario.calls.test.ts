import { describe, expect, it } from "vitest";

import { forbiddingIo } from "#tests/fixtures/scenario";
import { discardAt, lastState, runClean, seatsAt, stateAt } from "#tests/fixtures/scenario-runs";
import { branchAfter, loadSeatScenario, receivedPayload } from "#tests/fixtures/seat-transcripts";
import { type WirePayload } from "#tests/fixtures/wire";
import {
    type LiveClient,
    type ScenarioRun,
    type SeatScenario,
    decisionOf,
    nextDeadline,
    roundConfirmOf,
    scenarioStateIndex,
    stepGameClient,
    timelineStates,
} from "@/entities/client";
import {
    CALL_TYPE,
    EVENT_TYPE,
    KAN_TYPE,
    WIRE_KEY,
    buildPonAction,
    tileType,
} from "@/shared/protocol";

const CALL_PROMPT = loadSeatScenario("call_prompt_seat_1");
const CHANKAN_ROBBED_DECLARER = loadSeatScenario("chankan_robbed_seat_1");
const CHANKAN_ROBBED_ROBBER = loadSeatScenario("chankan_robbed_seat_3");
const CHANKAN_PASSED = loadSeatScenario("chankan_passed_seat_3");
const NINE_MAN_COPIES = [32, 33, 34, 35];

const CALLED_THREE_MAN = 8;
const PON_THREE_MAN = {
    offer: { kind: "pon", pair: [9, 10], tileId: CALLED_THREE_MAN },
    type: "choose",
} as const;
const PON_THREE_MAN_SENT = {
    message: buildPonAction(CALLED_THREE_MAN, [9, 10], 2),
    type: "send",
} as const;

function wireDecisionStep(waitId: number, bankSeconds: number): WirePayload {
    return {
        [WIRE_KEY.BANK_SECONDS]: bankSeconds,
        [WIRE_KEY.SESSION_TYPE]: "decision_step",
        [WIRE_KEY.WAIT_ID]: waitId,
    };
}

describe("stepGameClient - generated call prompt", () => {
    const { scenario, transcript } = CALL_PROMPT;

    it("opens the prompt with its open kan, pon and both chis on the prompt's wait, running no IO", () => {
        const { calls, result } = forbiddingIo(() => {
            const run = runClean(scenario);
            return {
                dealt: stateAt(scenario, run, "dealt"),
                prompt: stateAt(scenario, run, "prompt"),
            };
        });
        const { dealt, prompt } = result;

        expect(calls).toEqual([0, 0, 0, 0]);
        expect(decisionOf(dealt)).toBeNull();
        expect(decisionOf(prompt)).toEqual({
            baseDeadline: 3000 + 5000,
            callType: CALL_TYPE.MELD,
            deadline: 3000 + 25_000,
            fromSeat: 0,
            kind: "call",
            offers: [
                { kanType: KAN_TYPE.OPEN, kind: "kan", tileId: CALLED_THREE_MAN },
                { kind: "pon", pair: [9, 10], tileId: CALLED_THREE_MAN },
                { kind: "chi", sequence: [4, 12], tileId: CALLED_THREE_MAN },
                { kind: "chi", sequence: [0, 4], tileId: CALLED_THREE_MAN },
            ],
            openedAt: 3000,
            status: { kind: "open" },
            tileId: CALLED_THREE_MAN,
            waitId: receivedPayload(transcript, "prompt")[WIRE_KEY.WAIT_ID],
        });
        expect(prompt.table.players[1].tiles).toEqual(
            receivedPayload(transcript, "dealt")[WIRE_KEY.MY_TILES],
        );
        expect(seatsAt(prompt)).toEqual([
            { concealed: 13, discards: [CALLED_THREE_MAN], tiles: 0 },
            { concealed: 0, discards: [], tiles: 13 },
            { concealed: 13, discards: [], tiles: 0 },
            { concealed: 13, discards: [], tiles: 0 },
        ]);
        expect(prompt.table.tilesRemaining).toBe(69);
        expect(nextDeadline(prompt)).toBe(28_000);
    });

    it("sends the chi once: a second choice before the meld arrives sends nothing", () => {
        const chi = {
            offer: { kind: "chi", sequence: [0, 4], tileId: CALLED_THREE_MAN },
            type: "choose",
        } as const;
        const twice = branchAfter(scenario, "chi chosen", [
            {
                event: { at: 5000, kind: "server_message", raw: wireDecisionStep(2, 20) },
                label: "late step",
            },
            { event: { at: 5000, intent: chi, kind: "intent" }, label: "chi again" },
        ]);
        const run = runClean(twice);
        const submitted = {
            at: 5000,
            bySwitch: null,
            intent: chi,
            kind: "submitted",
        };

        expect(decisionOf(stateAt(twice, run, "chi chosen"))?.status).toEqual(submitted);
        expect(decisionOf(stateAt(twice, run, "chi again"))?.status).toEqual(submitted);
        expect(nextDeadline(stateAt(twice, run, "chi again"))).toBeNull();
    });

    it("restarts the prompt's time from the bank of its own step's reply, and leaves it for another wait's", () => {
        const stepped = branchAfter(scenario, "prompt", [
            {
                event: { at: 7000, kind: "server_message", raw: wireDecisionStep(1, 20) },
                label: "other wait's step",
            },
            {
                event: { at: 10_000, kind: "server_message", raw: wireDecisionStep(2, 18) },
                label: "own step",
            },
        ]);
        const run = runClean(stepped);
        const prompted = decisionOf(stateAt(stepped, run, "prompt"));

        expect(decisionOf(stateAt(stepped, run, "other wait's step"))).toEqual(prompted);
        expect(decisionOf(stateAt(stepped, run, "own step"))).toEqual({
            ...prompted,
            baseDeadline: 15_000,
            deadline: 33_000,
            openedAt: 10_000,
        });
    });

    it("opens the turn after the chi with the kuikae types the server named", () => {
        const run = runClean(scenario);
        const turn = stateAt(scenario, run, "turn");
        const turnPayload = receivedPayload(transcript, "turn");

        expect(decisionOf(turn)).toMatchObject({
            deadline: 5000 + (5 + 20) * 1000,
            kind: "turn",
            offers: [],
            opening: { kind: "after_call", kuikaeTileTypes: turnPayload[WIRE_KEY.KUIKAE_TILES] },
            waitId: turnPayload[WIRE_KEY.WAIT_ID],
        });
        expect(turn.table.players[1].melds.map((meld) => meld.tileIds)).toEqual([[0, 4, 8]]);
        expect(turn.table.players[1].tiles).toHaveLength(11);
    });

    it("drops the turn after the chi with the socket, and the turn re-sent after the takeover keeps its kuikae, no drawn tile and its deadline", () => {
        const run = runClean(scenario);
        const resent = stateAt(scenario, run, "turn re-sent");
        const resentPayload = receivedPayload(transcript, "turn re-sent");

        expect(decisionOf(stateAt(scenario, run, "dropped"))).toBeNull();
        expect(decisionOf(resent)).toMatchObject({
            deadline: 5000 + (5 + 20) * 1000,
            kind: "turn",
            offers: [],
            openedAt: 7000,
            opening: { kind: "after_call", kuikaeTileTypes: resentPayload[WIRE_KEY.KUIKAE_TILES] },
            status: { kind: "open" },
            waitId: receivedPayload(transcript, "turn")[WIRE_KEY.WAIT_ID],
        });
        expect(resent.table.players[1].melds.map((meld) => meld.tileIds)).toEqual([[0, 4, 8]]);
        expect(resent.table.players[1].tiles).toHaveLength(11);
        expect(resent.table.players[1].drawnTileId).toBeNull();
    });

    it("keeps a decision open on an intent it does not take, sending nothing: a discard kuikae forbids or a pass on the turn, a discard on the prompt", () => {
        const pass = { at: 6100, intent: { type: "pass" }, kind: "intent" } as const;
        const kuikae = branchAfter(scenario, "turn", [
            { event: discardAt(6000, 9), label: "kuikae discard" },
            { event: pass, label: "pass" },
        ]);
        const onPrompt = branchAfter(scenario, "pon prompt", [
            { event: discardAt(12_100, 56), label: "prompt discard" },
        ]);
        const run = runClean(kuikae);
        const promptRun = runClean(onPrompt);
        const turn = decisionOf(stateAt(kuikae, run, "turn"));
        const prompt = decisionOf(stateAt(onPrompt, promptRun, "pon prompt"));

        expect(turn?.status.kind).toBe("open");
        expect(prompt?.kind).toBe("call");
        expect(decisionOf(stateAt(kuikae, run, "kuikae discard"))).toEqual(turn);
        expect(decisionOf(stateAt(kuikae, run, "pass"))).toEqual(turn);
        expect(decisionOf(stateAt(onPrompt, promptRun, "prompt discard"))).toEqual(prompt);
    });

    it("closes a prompt left open when the next seat's draw notice shows the server passed for it", () => {
        const notice = {
            [WIRE_KEY.SEAT]: 3,
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DRAW_NOTICE,
            [WIRE_KEY.TILES_REMAINING]: 67,
        };
        const passedOver = branchAfter(scenario, "pon prompt", [
            { event: { at: 13_000, kind: "server_message", raw: notice }, label: "seat 3 drew" },
        ]);
        const run = runClean(passedOver);

        expect(decisionOf(stateAt(passedOver, run, "pon prompt"))?.status.kind).toBe("open");
        expect(decisionOf(stateAt(passedOver, run, "seat 3 drew"))).toBeNull();
    });

    it("passes the pon prompt, and the next draw opens the turn with the bank the server left", () => {
        const run = runClean(scenario);
        const next = stateAt(scenario, run, "next turn");
        const drawPayload = receivedPayload(transcript, "next turn");

        expect(decisionOf(stateAt(scenario, run, "pon prompt"))).toMatchObject({
            fromSeat: 2,
            offers: [{ kind: "pon", pair: [96, 97], tileId: 98 }],
        });
        expect(decisionOf(stateAt(scenario, run, "passed"))?.status.kind).toBe("submitted");
        expect(decisionOf(next)).toMatchObject({
            deadline: 14_000 + (5 + 18) * 1000,
            kind: "turn",
            opening: { drawnTileId: 72, kind: "draw" },
            waitId: drawPayload[WIRE_KEY.WAIT_ID],
        });
        expect(next.table.players[1].drawnTileId).toBe(72);
        expect(next.table.tilesRemaining).toBe(65);
    });

    it("keeps an expired prompt for display: a late choice still sends once, with or without a tick first", () => {
        const late = { at: 28_500, intent: PON_THREE_MAN, kind: "intent" } as const;
        const again = { at: 28_750, intent: PON_THREE_MAN, kind: "intent" } as const;
        const ticked = branchAfter(scenario, "prompt", [
            { event: { at: 27_999, kind: "tick" }, label: "just before" },
            { event: { at: 28_000, kind: "tick" }, label: "deadline" },
            { effects: [PON_THREE_MAN_SENT], event: late, label: "late" },
            { event: again },
        ]);
        const unticked = branchAfter(scenario, "prompt", [
            { effects: [PON_THREE_MAN_SENT], event: late, label: "late" },
            { event: again },
        ]);
        const tickedRun = runClean(ticked);
        const untickedRun = runClean(unticked);

        expect(decisionOf(stateAt(ticked, tickedRun, "just before"))?.status).toEqual({
            kind: "open",
        });
        expect(decisionOf(stateAt(ticked, tickedRun, "deadline"))?.status).toEqual({
            kind: "expired",
        });
        expect(nextDeadline(stateAt(ticked, tickedRun, "deadline"))).toBeNull();
        expect(decisionOf(stateAt(ticked, tickedRun, "late"))).toEqual(
            decisionOf(stateAt(unticked, untickedRun, "late")),
        );
    });
});

/** The wall, then the kan declarer's (seat 1's) closed hand size, its melds' types and tile ids. */
function declarerAt(state: LiveClient): {
    readonly tilesRemaining: number;
    readonly handSize: number;
    readonly melds: unknown[];
} {
    const [, declarer] = state.table.players;
    return {
        handSize: declarer.tiles.length + declarer.concealedCount,
        melds: declarer.melds.map((meld) => [meld.meldType, meld.tileIds]),
        tilesRemaining: state.table.tilesRemaining,
    };
}

/** The state after the step labelled `label`, stepped once more with the same event, as no transcript sends it. */
function steppedAgain(scenario: SeatScenario, run: ScenarioRun, label: string): LiveClient {
    const index = scenarioStateIndex(scenario, label);
    return stepGameClient(timelineStates(run.timeline)[index], scenario.steps[index - 1].event)
        .state;
}

describe("stepGameClient - generated chankan", () => {
    it("robber: the prompt shows the closed kan declared, and the ron that robs it takes nothing more", () => {
        const { scenario } = CHANKAN_ROBBED_ROBBER;
        const run = runClean(scenario);
        const prompt = stateAt(scenario, run, "chankan prompt");
        const roundEnd = stateAt(scenario, run, "round end");
        const kan = { handSize: 10, melds: [["closed_kan", NINE_MAN_COPIES]], tilesRemaining: 64 };

        expect(declarerAt(stateAt(scenario, run, "discarded"))).toEqual({
            handSize: 13,
            melds: [],
            tilesRemaining: 66,
        });
        expect(declarerAt(prompt)).toEqual(kan);
        expect(decisionOf(prompt)).toMatchObject({
            callType: CALL_TYPE.CHANKAN,
            offers: [{ kind: "ron" }],
        });
        expect(declarerAt(roundEnd)).toEqual(kan);
        expect(roundEnd.table.roundEndResult?.winners).toMatchObject([
            { seat: 3, winningTile: 32 },
        ]);
    });

    it("declarer: the round end takes the robbed kan's four tiles out of the known hand once", () => {
        const { scenario } = CHANKAN_ROBBED_DECLARER;
        const run = runClean(scenario);
        const kanDraw = stateAt(scenario, run, "kan draw");
        const roundEnd = stateAt(scenario, run, "round end");

        expect(declarerAt(kanDraw)).toEqual({ handSize: 14, melds: [], tilesRemaining: 64 });
        expect(decisionOf(kanDraw)?.offers).toEqual([
            { kanType: KAN_TYPE.CLOSED, kind: "kan", tileId: 32 },
        ]);
        expect(declarerAt(roundEnd)).toEqual({
            handSize: 10,
            melds: [["closed_kan", NINE_MAN_COPIES]],
            tilesRemaining: 64,
        });
        expect(roundEnd.table.players[1].tiles).not.toContain(35);
    });

    it("declarer: the snapshot of the round advance shows the kan its result robbed, as the round end did", () => {
        const { scenario } = CHANKAN_ROBBED_DECLARER;
        const run = runClean(scenario);
        const roundEnd = stateAt(scenario, run, "round end");
        const reconnected = stateAt(scenario, run, "reconnected");

        expect(reconnected.table.phase).toBe("round_ended");
        expect(declarerAt(reconnected)).toEqual(declarerAt(roundEnd));
        expect(reconnected.table.players[1].tiles).toEqual(roundEnd.table.players[1].tiles);
        expect(roundConfirmOf(reconnected)).toEqual(roundConfirmOf(roundEnd));
    });

    it("robber who passes: the kan's meld shows the added kan before its prompt, and a reconnect's snapshot shows it declared", () => {
        const { scenario } = CHANKAN_PASSED;
        const run = runClean(scenario);
        const kan = { handSize: 10, melds: [["added_kan", [56, 57, 58, 59]]], tilesRemaining: 65 };
        const promptAgain = steppedAgain(scenario, run, "chankan prompt");

        expect(
            [
                stateAt(scenario, run, "kan"),
                stateAt(scenario, run, "chankan prompt"),
                promptAgain,
                stateAt(scenario, run, "reconnected"),
                stateAt(scenario, run, "prompt re-sent"),
            ].map(declarerAt),
        ).toEqual([kan, kan, kan, kan, kan]);
        expect(stateAt(scenario, run, "kan").table.players[1].melds[0]).toMatchObject({
            addedTileId: 59,
        });
        expect(lastState(run).table.players.map(({ passedKinds }) => passedKinds)).toEqual([
            [tileType(59)],
            [],
            [tileType(59)],
            [tileType(59)],
        ]);
    });
});
