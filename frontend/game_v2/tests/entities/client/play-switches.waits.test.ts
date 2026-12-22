import { describe, expect, expectTypeOf, it } from "vitest";

import {
    ALL_OFF,
    bySwitch,
    drawnDiscard,
    lastState,
    promptPass,
    received,
    runClean,
    sent,
    stateAt,
    stepAt,
    stepEffects,
} from "#tests/fixtures/play-switches";
import {
    type GeneratedScenario,
    answeredBySwitch,
    branchAfter,
    checkpointState,
    expecting,
    loadSeatScenario,
    receivedPayload,
    switchedOnBefore,
} from "#tests/fixtures/seat-transcripts";
import { wireRoundEnd, wireRuleRefusal, wireSessionError } from "#tests/fixtures/wire";
import {
    AUTO_WIN_RON_HOLD_MS,
    NO_PLAY_UI,
    type ReplayClient,
    type ScenarioStep,
    type SeatScenario,
    decisionOf,
    desyncOf,
    playDisplay,
    roundConfirmOf,
    scenarioStateIndex,
    stepGameClient,
    takesIntent,
} from "@/entities/client";
import {
    EVENT_TYPE,
    NUM_TILES,
    PLAYER_ACTION,
    SESSION_ERROR_CODE,
    WIRE_KEY,
    buildPassAction,
    buildResyncMessage,
} from "@/shared/protocol";

/**
 * The generated drop, reopen and snapshot of a transcript's reconnect, played again after the step labelled `label`,
 * the snapshot naming the wait `waitId`: a second drop that missed what came between.
 */
function rejoinedAfter(
    { scenario, transcript }: GeneratedScenario,
    label: string,
    waitId: unknown,
): readonly ScenarioStep[] {
    const shift = stepAt(scenario, label).at - stepAt(scenario, "dropped").at;
    const rejoining = scenario.steps
        .slice(
            scenarioStateIndex(scenario, "dropped") - 1,
            scenarioStateIndex(scenario, "reopened"),
        )
        .map(({ effects, event }) => ({ effects, event: { ...event, at: event.at + shift } }));
    const at = stepAt(scenario, "reconnected").at + shift;
    const snapshot = { ...receivedPayload(transcript, "reconnected"), [WIRE_KEY.WAIT_ID]: waitId };
    return [...rejoining, { event: { at, kind: "server_message", raw: snapshot } }];
}

/**
 * A branch of `switched` (a generated scenario with switches turned on) that drops after the step labelled `label`
 * and reconnects as `generated` later does, from its drop through its snapshot: the drop missing what came between.
 */
function droppedAfter(
    switched: SeatScenario,
    generated: SeatScenario,
    label: string,
): SeatScenario {
    const reconnecting = generated.steps.slice(
        scenarioStateIndex(generated, "dropped") - 1,
        scenarioStateIndex(generated, "reconnected"),
    );
    const kept = switched.steps.slice(0, scenarioStateIndex(switched, label));
    return { ...switched, steps: [...kept, ...reconnecting] };
}

/**
 * The reconnect with No calls on, where the reopened socket gets a prompt on a wait it never saw and a round end before
 * the snapshot admits it; then the snapshot of that wait, No calls turned on again (the round end's table left the
 * hand), the prompt re-sent, the player's pass, and the snapshot and prompt repeated once more.
 */
function earlyWaitBranch(): { readonly early: SeatScenario; readonly waitId: number } {
    const { scenario, transcript } = loadSeatScenario("reconnect_seat_1");
    const prompt = receivedPayload(transcript, "prompt re-sent");
    const waitId = Number(prompt[WIRE_KEY.WAIT_ID]) + 1;
    const unseen = { ...prompt, [WIRE_KEY.WAIT_ID]: waitId };
    const snapshot = { ...receivedPayload(transcript, "reconnected"), [WIRE_KEY.WAIT_ID]: waitId };
    const noCalls = { playSwitch: "no_calls", type: "toggle_switch" } as const;
    const early = branchAfter(switchedOnBefore(scenario, "reopened", ["no_calls"]), "reopened", [
        received(5500, unseen, "early prompt"),
        received(5500, wireRoundEnd(waitId + 1), "early round end"),
        received(5500, snapshot, "admitted"),
        { event: { at: 5500, intent: noCalls, kind: "intent" } },
        received(5500, unseen, "prompt re-sent"),
        {
            effects: [sent(buildPassAction(waitId))],
            event: { at: 6000, intent: { type: "pass" }, kind: "intent" },
        },
        received(6100, snapshot, "snapshot again"),
        received(6100, unseen, "prompt again"),
    ]);
    return { early, waitId };
}

describe("stepGameClient - riichi's discard", () => {
    it("is held again and sent for a draw re-sent after a reconnect that cut its first hold", () => {
        const { scenario, transcript } = loadSeatScenario("riichi_reconnect_seat_1");
        const { [WIRE_KEY.AVAILABLE_ACTIONS]: _offers, ...firstDraw } = receivedPayload(
            transcript,
            "first draw",
        );
        const draw = {
            ...firstDraw,
            [WIRE_KEY.PACKED_MOVE]: NUM_TILES + 135,
            [WIRE_KEY.WAIT_ID]: receivedPayload(transcript, "reconnected")[WIRE_KEY.WAIT_ID],
        };
        const rejoined = scenario.steps.slice(
            scenarioStateIndex(scenario, "dropped") - 1,
            scenarioStateIndex(scenario, "reconnected"),
        );
        const { at } = stepAt(scenario, "reconnected");
        const branch = branchAfter(scenario, "riichi accepted", [
            received(5000, draw, "drawn"),
            ...rejoined,
            received(at, draw, "drawn again"),
            { event: { at: at + 999, kind: "tick" }, label: "waiting" },
            {
                effects: [drawnDiscard(draw)],
                event: { at: at + 1000, kind: "tick" },
                label: "sent",
            },
        ]);
        const run = runClean(branch);

        expect(stateAt(branch, run, "waiting").automaticAnswer?.due).toBe(at + 1000);
        expect(decisionOf(stateAt(branch, run, "sent"))?.status.kind).toBe("submitted");
    });
});

describe("stepGameClient - play switches", () => {
    it("never answers a wait re-sent after a reconnect, seen with the switch on or off, and No calls stays on through it", () => {
        const { scenario, transcript } = loadSeatScenario("reconnect_seat_1");
        const pass = promptPass(receivedPayload(transcript, "prompt"));
        const switched = expecting(switchedOnBefore(scenario, "prompt", ["no_calls"]), "prompt", [
            pass,
        ]);
        const switchedLate = switchedOnBefore(scenario, "reopened", ["no_calls"]);
        const run = runClean(switched);
        const resent = stateAt(switched, run, "prompt re-sent");
        const resentLate = stateAt(switchedLate, runClean(switchedLate), "prompt re-sent");

        expect(bySwitch(stateAt(switched, run, "prompt"))).toBe("no_calls");
        expect(bySwitch(resent)).toBe("open");
        expect(bySwitch(resentLate)).toBe("open");
        expect(resent.switches.no_calls).toBe(true);
        expect(playDisplay(resent, NO_PLAY_UI).decisionStanding).toBe("open");
    });

    it("answers a wait first seen on the reconnect, its first sending lost to the drop", () => {
        const { scenario, transcript } = loadSeatScenario("reconnect_seat_1");
        const pass = promptPass(receivedPayload(transcript, "prompt re-sent"));
        const switched = switchedOnBefore(scenario, "prompt", ["no_calls"]);
        const lost = switched.steps.toSpliced(scenarioStateIndex(switched, "prompt") - 1, 1);
        const missed = expecting({ ...switched, steps: lost }, "prompt re-sent", [pass]);
        const branch = branchAfter(missed, "prompt re-sent", []);
        const run = runClean(branch);

        expect(bySwitch(stateAt(branch, run, "prompt re-sent"))).toBe("no_calls");
    });

    it("answers at once a new wait first seen on a later reconnect whose snapshot names it", () => {
        const generated = loadSeatScenario("reconnect_seat_1");
        const { scenario, transcript } = generated;
        const switchedOn = switchedOnBefore(scenario, "prompt", ["no_calls", "auto_win"]);
        const passed = expecting(switchedOn, "prompt", [
            promptPass(receivedPayload(transcript, "prompt")),
        ]);
        const ronPrompt = receivedPayload(transcript, "ron prompt");
        const rejoined = rejoinedAfter(generated, "discarded", ronPrompt[WIRE_KEY.WAIT_ID]);
        const promptAt = rejoined.at(-1)?.event.at ?? 0;
        const missed = branchAfter(passed, "discarded", [
            ...rejoined,
            {
                effects: stepEffects(scenario, "ron chosen"),
                event: { at: promptAt, kind: "server_message", raw: ronPrompt },
                label: "ron prompt",
            },
        ]);
        const run = runClean(missed);

        expect(bySwitch(stateAt(missed, run, "ron prompt"))).toBe("auto_win");
    });

    it("Auto win answers at once a ron prompt re-sent after a reconnect, past a refused resync, the drop having cut its held answer", () => {
        const generated = loadSeatScenario("reconnect_seat_1");
        const { scenario, transcript } = generated;
        const ronPrompt = receivedPayload(transcript, "ron prompt");
        const rejoined = rejoinedAfter(generated, "ron prompt", ronPrompt[WIRE_KEY.WAIT_ID]);
        const resentAt = rejoined.at(-1)?.event.at ?? 0;
        const resent = branchAfter(
            switchedOnBefore(scenario, "ron prompt", ["auto_win"]),
            "ron prompt",
            [
                ...rejoined,
                received(
                    resentAt,
                    wireSessionError(SESSION_ERROR_CODE.RATE_LIMITED),
                    "resync refused",
                ),
                {
                    effects: stepEffects(scenario, "ron chosen"),
                    event: { at: resentAt, kind: "server_message", raw: ronPrompt },
                    label: "ron prompt re-sent",
                },
            ],
        );
        const run = runClean(resent);

        expect(bySwitch(stateAt(resent, run, "ron prompt re-sent"))).toBe("auto_win");
    });

    it("never answers a new wait while the client cannot send: a prompt or round end before the snapshot admits the reconnect is owed by no one, and the prompt re-sent after it is the player's to answer, once", () => {
        const { early, waitId } = earlyWaitBranch();
        const run = runClean(early);
        const before = stateAt(early, run, "early prompt");
        const roundEnd = stateAt(early, run, "early round end");
        const resent = stateAt(early, run, "prompt re-sent");

        expect(before.session).toMatchObject({
            identity: { kind: "reconnect" },
            status: "identifying",
        });
        expect(before.switches.no_calls).toBe(true);
        expect(before.highestOpenedWaitId).toBe(waitId);
        expect(decisionOf(before)).toBeNull();
        expect(roundEnd.session.status).toBe("identifying");
        expect(roundEnd.table.phase).toBe("round_ended");
        expect(roundConfirmOf(roundEnd)).toBeNull();
        expect(resent.switches.no_calls).toBe(true);
        expect(bySwitch(resent)).toBe("open");
        expect(decisionOf(stateAt(early, run, "prompt again"))?.status).toMatchObject({
            bySwitch: null,
            intent: { type: "pass" },
            kind: "submitted",
        });
    });

    it("takes a play switch only on a live seat: never once the session ended, nor on a replay's board", () => {
        const toggle = {
            at: 4000,
            intent: { playSwitch: "auto_win", type: "toggle_switch" },
            kind: "intent",
        } as const;
        const ended = stepGameClient(checkpointState("own_turn_seat_1", "first draw"), {
            at: 3900,
            code: 4002,
            kind: "transport_closed",
            reason: "",
        }).state;
        const toggled = stepGameClient(ended, toggle);

        expect(ended.session.status).toBe("ended");
        expect(ended.table.phase).toBe("in_round");
        expect(takesIntent(ended, toggle.intent)).toBe(false);
        expect(toggled).toEqual({ effects: [], state: { ...ended, now: 4000 } });
        expectTypeOf<ReplayClient>().not.toExtend<Parameters<typeof takesIntent>[0]>();
        expectTypeOf<ReplayClient>().not.toExtend<Parameters<typeof stepGameClient>[0]>();
    });

    it.each([
        {
            [WIRE_KEY.AVAILABLE_ACTIONS]: [{ [WIRE_KEY.ACTION]: 999 }],
            name: "an action code it does not know",
        },
        {
            [WIRE_KEY.AVAILABLE_ACTIONS]: [{ [WIRE_KEY.ACTION]: PLAYER_ACTION.RIICHI }],
            name: "a riichi with no discard",
        },
    ])(
        "Auto discard never answers a draw offering $name, a loss of step instead",
        ({ [WIRE_KEY.AVAILABLE_ACTIONS]: aa }) => {
            const turn = checkpointState("own_turn_seat_1", "first draw");
            const seat = turn.viewerSeat ?? 0;
            const [drawnTile] = turn.table.players[seat].tiles;
            const switchedOn = stepGameClient(turn, {
                at: 3100,
                intent: { playSwitch: "auto_discard", type: "toggle_switch" },
                kind: "intent",
            }).state;

            const unreadable = stepGameClient(switchedOn, {
                at: 3200,
                kind: "server_message",
                raw: {
                    [WIRE_KEY.AVAILABLE_ACTIONS]: aa,
                    [WIRE_KEY.BANK_SECONDS]: 30,
                    [WIRE_KEY.PACKED_MOVE]: seat * NUM_TILES + drawnTile,
                    [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DRAW,
                    [WIRE_KEY.TILES_REMAINING]: 69,
                    [WIRE_KEY.WAIT_ID]: 999,
                },
            });
            expect(unreadable.effects.map((effect) => effect.type)).toEqual([
                "report_protocol_failure",
                "send",
            ]);
            expect(unreadable.effects[1]).toEqual(sent(buildResyncMessage()));
            expect(decisionOf(unreadable.state)).toBeNull();
            expect(desyncOf(unreadable.state)?.cause).toBe("unreadable_message");
        },
    );

    it("never answers again a decision the server's refusal reopened", () => {
        const { scenario, transcript } = loadSeatScenario("anchor_seat_1");
        const ownTurn = receivedPayload(transcript, "own turn");
        const discard = drawnDiscard(ownTurn);
        const switchedOn = switchedOnBefore(scenario, "own turn", ["auto_discard"]);
        const refusal = {
            at: 21_200,
            kind: "server_message",
            raw: wireRuleRefusal(Number(ownTurn[WIRE_KEY.WAIT_ID])),
        } as const;
        const switched = branchAfter(switchedOn, "own turn", [
            { effects: [discard], event: { at: 21_000, kind: "tick" }, label: "sent" },
            { event: refusal, label: "refused" },
            { event: { at: 21_300, kind: "tick" } },
            {
                effects: stepEffects(scenario, "discarded"),
                event: { ...stepAt(scenario, "discarded"), at: 21_500 },
                label: "discarded",
            },
        ]);
        const run = runClean(switched);

        expect(bySwitch(stateAt(switched, run, "sent"))).toBe("auto_discard");
        expect(bySwitch(stateAt(switched, run, "refused"))).toBe("open");
        expect(bySwitch(stateAt(switched, run, "discarded"))).toBeNull();
    });

    it("No calls leaves a prompt offering ron and chi to the player", () => {
        const { scenario } = loadSeatScenario("double_ron_seat_1");
        const switched = switchedOnBefore(scenario, "ron prompt", ["no_calls"]);
        const run = runClean(switched);

        expect(bySwitch(stateAt(switched, run, "ron chosen"))).toBeNull();
    });

    it("turns the switches off on a reconnect's snapshot of a round result pending, and offers none between hands", () => {
        const { scenario } = loadSeatScenario("double_ron_seat_1");
        const switched = answeredBySwitch(
            switchedOnBefore(scenario, "ron prompt", ["auto_win", "no_calls"]),
            { answer: "ron chosen", holdMs: AUTO_WIN_RON_HOLD_MS, opens: "ron prompt" },
        );
        const droppedInHand = droppedAfter(switched, scenario, "ron chosen");
        const run = runClean(switched);
        const roundEnd = stateAt(switched, run, "round end");

        expect(roundEnd.switches).toEqual({ ...ALL_OFF, auto_win: true, no_calls: true });
        expect(playDisplay(roundEnd, NO_PLAY_UI).switches).toEqual([]);
        expect(stateAt(switched, run, "reconnected").switches).toEqual(ALL_OFF);
        expect(lastState(runClean(droppedInHand)).switches).toEqual(ALL_OFF);
    });

    it("turns the switches off on a reconnect's snapshot of the next hand, the drop having missed its deal", () => {
        const { scenario } = loadSeatScenario("game_end_reconnect_seat_1");
        const switched = switchedOnBefore(scenario, "kyuushu chosen", ["auto_win"]);
        const inHand = droppedAfter(switched, scenario, "kyuushu chosen");
        const atResult = droppedAfter(switched, scenario, "kyuushu round end");
        const atResultRun = runClean(atResult);

        expect(stateAt(atResult, atResultRun, "kyuushu round end").switches.auto_win).toBe(true);
        expect(stateAt(atResult, atResultRun, "reconnected").switches).toEqual(ALL_OFF);
        expect(lastState(runClean(inHand)).switches).toEqual(ALL_OFF);
    });
});
