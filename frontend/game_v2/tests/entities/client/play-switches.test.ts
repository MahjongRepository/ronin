import { describe, expect, expectTypeOf, it } from "vitest";

import {
    type GeneratedScenario,
    answeredBySwitch,
    branchAfter,
    checkpointState,
    expecting,
    insertedAfter,
    loadSeatScenario,
    receivedPayload,
    switchedOnBefore,
} from "#tests/fixtures/seat-transcripts";
import { wireRoundEnd, wireRuleRefusal } from "#tests/fixtures/wire";
import {
    AUTO_WIN_RON_HOLD_MS,
    AUTO_WIN_TSUMO_HOLD_MS,
    type ClientEffect,
    type LiveClient,
    NO_PLAY_UI,
    type ReplayClient,
    type ScenarioRun,
    type ScenarioStep,
    type SeatScenario,
    decisionOf,
    desyncOf,
    nextDeadline,
    playDisplay,
    roundConfirmOf,
    runSeatScenario,
    scenarioStateIndex,
    soundCues,
    stepGameClient,
    takesIntent,
    timelineStates,
} from "@/entities/client";
import {
    type ClientMessage,
    EVENT_TYPE,
    NUM_TILES,
    PLAYER_ACTION,
    WIRE_KEY,
    buildDiscardAction,
    buildPassAction,
    buildResyncMessage,
} from "@/shared/protocol";

const ALL_OFF = { auto_discard: false, auto_win: false, no_calls: false };

function runClean(scenario: SeatScenario): ScenarioRun {
    const run = runSeatScenario(scenario);
    expect(run.mismatches).toEqual([]);
    return run;
}

function stateAt(scenario: SeatScenario, run: ScenarioRun, label: string): LiveClient {
    return timelineStates(run.timeline)[scenarioStateIndex(scenario, label)];
}

function stepAt(scenario: SeatScenario, label: string): ScenarioStep["event"] {
    return scenario.steps[scenarioStateIndex(scenario, label) - 1].event;
}

function stepEffects(scenario: SeatScenario, label: string): readonly ClientEffect[] {
    return scenario.steps[scenarioStateIndex(scenario, label) - 1].effects ?? [];
}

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

function keepToggledBefore(
    scenario: SeatScenario,
    label: string,
    { answer = [], keep }: { readonly answer?: readonly ClientEffect[]; readonly keep: boolean },
): SeatScenario {
    const index = scenarioStateIndex(scenario, label) - 1;
    const { at } = scenario.steps[index].event;
    const step: ScenarioStep = {
        effects: [{ keep, type: "save_keep_auto_win" }, ...answer],
        event: { at, intent: { type: "toggle_keep_auto_win" }, kind: "intent" },
    };
    return { ...scenario, steps: scenario.steps.toSpliced(index, 0, step) };
}

/** The keep-Auto-win setting turned on while the prompt `ron chosen` answers is open: its ron sent with the press. */
function keptAnsweringRon(scenario: SeatScenario): SeatScenario {
    const ron = stepEffects(scenario, "ron chosen");
    return expecting(
        keepToggledBefore(scenario, "ron chosen", { answer: ron, keep: true }),
        "ron chosen",
        [],
    );
}

function lastState(run: ScenarioRun): LiveClient {
    return timelineStates(run.timeline).at(-1) ?? run.timeline.start;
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

function bySwitch(state: LiveClient): unknown {
    const status = decisionOf(state)?.status;
    return status?.kind === "submitted" ? status.bySwitch : status?.kind;
}

function sent(message: ClientMessage): ClientEffect {
    return { message, type: "send" };
}

function received(at: number, raw: Record<string, unknown>, label: string): ScenarioStep {
    return { event: { at, kind: "server_message", raw }, label };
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

/** The discard of the tile a draw's payload drew, on its wait: what Auto discard sends, written by hand. */
function drawnDiscard(draw: Readonly<Record<string, unknown>>): ClientEffect {
    return sent(
        buildDiscardAction(
            Number(draw[WIRE_KEY.PACKED_MOVE]) % NUM_TILES,
            Number(draw[WIRE_KEY.WAIT_ID]),
        ),
    );
}

/** The pass of the prompt a payload carries, on its wait: what No calls sends, written by hand. */
function promptPass(prompt: Readonly<Record<string, unknown>>): ClientEffect {
    return sent(buildPassAction(Number(prompt[WIRE_KEY.WAIT_ID])));
}

function runPlainRiichiDraw(autoDiscard: boolean): {
    readonly branch: SeatScenario;
    readonly run: ScenarioRun;
    readonly tileId: number;
} {
    const { scenario, transcript } = loadSeatScenario("own_turn_seat_1");
    const { [WIRE_KEY.AVAILABLE_ACTIONS]: _offers, ...plain } = receivedPayload(
        transcript,
        "tsumo draw",
    );
    const refusal = wireRuleRefusal(Number(plain[WIRE_KEY.WAIT_ID]));
    const unswitched = branchAfter(scenario, "furiten", [
        received(13_000, plain, "plain"),
        received(13_500, plain, "repeated before discard"),
        { event: { at: 13_999, kind: "tick" }, label: "waiting" },
        {
            effects: [drawnDiscard(plain)],
            event: { at: 14_000, kind: "tick" },
            label: "sent",
        },
        received(14_001, plain, "repeated"),
        received(14_002, refusal, "refused"),
        { event: { at: 15_000, kind: "tick" } },
    ]);
    const branch = autoDiscard
        ? switchedOnBefore(unswitched, "plain", ["auto_discard"])
        : unswitched;
    return {
        branch,
        run: runClean(branch),
        tileId: Number(plain[WIRE_KEY.PACKED_MOVE]) % NUM_TILES,
    };
}

describe("automatic answers", () => {
    it("Auto win takes the tsumo over Auto discard once its draw has shown; the press after sends nothing", () => {
        const { scenario } = loadSeatScenario("own_turn_seat_1");
        const switched = answeredBySwitch(
            switchedOnBefore(scenario, "furiten", ["auto_win", "auto_discard"]),
            { answer: "tsumo chosen", holdMs: AUTO_WIN_TSUMO_HOLD_MS, opens: "tsumo draw" },
        );
        const run = runClean(switched);
        const drawn = stateAt(switched, run, "tsumo draw");

        expect([bySwitch(drawn), nextDeadline(drawn)]).toEqual([
            "open",
            stepAt(switched, "tsumo draw").at + AUTO_WIN_TSUMO_HOLD_MS,
        ]);
        expect(bySwitch(stateAt(switched, run, "held answer"))).toBe("auto_win");
        expect(decisionOf(stateAt(switched, run, "tsumo chosen"))?.status).toEqual(
            decisionOf(stateAt(switched, run, "held answer"))?.status,
        );
    });

    it("Auto win takes a chankan prompt's ron after its hold, which No calls never passes", () => {
        const { scenario } = loadSeatScenario("chankan_robbed_seat_3");
        const switched = answeredBySwitch(
            switchedOnBefore(scenario, "chankan prompt", ["auto_win", "no_calls"]),
            { answer: "ron chosen", holdMs: AUTO_WIN_RON_HOLD_MS, opens: "chankan prompt" },
        );
        const run = runClean(switched);

        expect(bySwitch(stateAt(switched, run, "chankan prompt"))).toBe("open");
        expect(bySwitch(stateAt(switched, run, "held answer"))).toBe("auto_win");
        const states = timelineStates(run.timeline);
        const cues = ["chankan prompt", "held answer", "round end"].map((label) => {
            const index = scenarioStateIndex(switched, label);
            return soundCues(states[index - 1], states[index]);
        });
        expect(cues).toEqual([[], [], ["yuki.ron", "yuki.yakuman"]]);
    });

    it("Auto win turned off while it holds a ron sends nothing, leaving the ron to the player", () => {
        const { scenario } = loadSeatScenario("double_ron_seat_1");
        const toggle = { playSwitch: "auto_win", type: "toggle_switch" } as const;
        const opened = stepAt(scenario, "ron prompt").at;
        const switched = insertedAfter(
            switchedOnBefore(scenario, "ron prompt", ["auto_win"]),
            "ron prompt",
            [
                { event: { at: opened + 100, intent: toggle, kind: "intent" } },
                { event: { at: opened + AUTO_WIN_RON_HOLD_MS, kind: "tick" } },
            ],
        );

        const run = runClean(switched);

        expect(bySwitch(stateAt(switched, run, "ron chosen"))).toBeNull();
    });

    it.each([
        ["auto_win", "double_ron_seat_1", "ron chosen"],
        ["no_calls", "call_prompt_seat_1", "passed"],
    ] as const)(
        "turning %s on answers the decision already open at once, the player's press after sending nothing",
        (playSwitch, name, answer) => {
            const { scenario } = loadSeatScenario(name);
            const index = scenarioStateIndex(scenario, answer) - 1;
            const press: ScenarioStep = {
                effects: stepEffects(scenario, answer),
                event: {
                    at: stepAt(scenario, answer).at,
                    intent: { playSwitch, type: "toggle_switch" },
                    kind: "intent",
                },
                label: "switched on",
            };
            const switched = expecting(
                { ...scenario, steps: scenario.steps.toSpliced(index, 0, press) },
                answer,
                [],
            );
            const run = runClean(switched);

            expect(bySwitch(stateAt(switched, run, "switched on"))).toBe(playSwitch);
        },
    );

    it("No calls passes a prompt of open kan, pon and chi before its controls show", () => {
        const { scenario, transcript } = loadSeatScenario("call_prompt_seat_1");
        const pass = promptPass(receivedPayload(transcript, "prompt"));
        const switched = switchedOnBefore(scenario, "prompt", ["no_calls"]);
        const passed = branchAfter(expecting(switched, "prompt", [pass]), "prompt", []);
        const run = runClean(passed);
        const prompt = stateAt(passed, run, "prompt");
        const display = playDisplay(prompt, NO_PLAY_UI);

        expect(bySwitch(prompt)).toBe("no_calls");
        expect([display.actions, display.decisionStanding]).toEqual([[], null]);
        expect(
            soundCues(
                timelineStates(run.timeline)[scenarioStateIndex(passed, "prompt") - 1],
                prompt,
            ),
        ).toEqual([]);
    });

    it("No calls and Auto discard leave riichi, a closed kan, a ron and a tsumo to the player, kept through a reconnect and off at the deal", () => {
        const { scenario } = loadSeatScenario("own_turn_seat_1");
        const switched = switchedOnBefore(scenario, "first draw", ["no_calls", "auto_discard"]);
        const run = runClean(switched);
        const on = { ...ALL_OFF, auto_discard: true, no_calls: true };

        expect(stateAt(switched, run, "draw re-sent").switches).toEqual(on);
        expect(stateAt(switched, run, "round end").switches).toEqual(on);
        expect(stateAt(switched, run, "next round").switches).toEqual(ALL_OFF);
    });

    it("leaves a kyuushu offer to the player with every switch on", () => {
        const { scenario } = loadSeatScenario("game_end_reconnect_seat_1");
        const switched = switchedOnBefore(scenario, "first draw", [
            "auto_win",
            "no_calls",
            "auto_discard",
        ]);

        const run = runClean(switched);

        expect(bySwitch(stateAt(switched, run, "kyuushu chosen"))).toBeNull();
    });
});

describe("automatic discards", () => {
    it("Auto discard holds a plain draw for one second, never discarding on the turn after the viewer's chi", () => {
        const { scenario, transcript } = loadSeatScenario("call_prompt_seat_1");
        const draw = receivedPayload(transcript, "next turn");
        const switched = branchAfter(
            switchedOnBefore(scenario, "prompt", ["auto_discard"]),
            "next turn",
            [
                received(14_500, draw, "repeated before discard"),
                { event: { at: 14_999, kind: "tick" }, label: "waiting" },
                {
                    effects: [drawnDiscard(draw)],
                    event: { at: 15_000, kind: "tick" },
                    label: "sent",
                },
                { event: { at: 16_000, kind: "tick" } },
            ],
        );
        const run = runClean(switched);

        expect(bySwitch(stateAt(switched, run, "discarded"))).toBeNull();
        const waiting = stateAt(switched, run, "waiting");
        expect(bySwitch(waiting)).toBe("open");
        expect(nextDeadline(waiting)).toBe(15_000);
        expect(
            waiting.table.players.find((player) => player.seat === waiting.viewerSeat)?.drawnTileId,
        ).toBe(Number(draw[WIRE_KEY.PACKED_MOVE]) % NUM_TILES);
        expect(bySwitch(stateAt(switched, run, "sent"))).toBe("auto_discard");
    });

    it("cancels a pending Auto discard when switched off, discarding the draw at once when switched back on", () => {
        const { scenario, transcript } = loadSeatScenario("call_prompt_seat_1");
        const discard = drawnDiscard(receivedPayload(transcript, "next turn"));
        const toggle = { playSwitch: "auto_discard", type: "toggle_switch" } as const;
        const switched = branchAfter(
            switchedOnBefore(scenario, "prompt", ["auto_discard"]),
            "next turn",
            [
                { event: { at: 14_500, intent: toggle, kind: "intent" } },
                { effects: [discard], event: { at: 14_600, intent: toggle, kind: "intent" } },
                { event: { at: 15_000, kind: "tick" } },
            ],
        );
        const state = lastState(runClean(switched));
        expect(bySwitch(state)).toBe("auto_discard");
        expect(state.switches.auto_discard).toBe(true);
    });

    it.each([false, true])(
        "holds a plain riichi draw for one second with no timer before discarding once (Auto discard: %s)",
        (autoDiscard) => {
            const { branch, run: unswitchedRun, tileId } = runPlainRiichiDraw(autoDiscard);
            const waiting = stateAt(branch, unswitchedRun, "waiting");
            expect(nextDeadline(waiting)).toBe(14_000);
            expect([
                decisionOf(waiting)?.status.kind,
                playDisplay(waiting, NO_PLAY_UI).countdown,
            ]).toEqual(["open", null]);
            expect(
                waiting.table.players.find((player) => player.seat === waiting.viewerSeat)
                    ?.drawnTileId,
            ).toBe(tileId);
            const submitted = stateAt(branch, unswitchedRun, "sent");
            const display = playDisplay(submitted, NO_PLAY_UI);
            expect([
                bySwitch(submitted),
                submitted.switches,
                display.actions,
                display.countdown,
            ]).toEqual([
                autoDiscard ? "auto_discard" : null,
                { ...ALL_OFF, auto_discard: autoDiscard },
                [],
                null,
            ]);
            expect(decisionOf(stateAt(branch, unswitchedRun, "repeated"))).toEqual(
                decisionOf(submitted),
            );
            expect(bySwitch(stateAt(branch, unswitchedRun, "refused"))).toBe("open");
        },
    );

    it("keeps the riichi discard scheduled when Auto discard is switched off during the hold", () => {
        const { branch } = runPlainRiichiDraw(true);
        const switchedOff = branchAfter(branch, "plain", [
            {
                event: {
                    at: 13_500,
                    intent: { playSwitch: "auto_discard", type: "toggle_switch" },
                    kind: "intent",
                },
            },
            { effects: stepEffects(branch, "sent"), event: { at: 14_000, kind: "tick" } },
        ]);
        const state = lastState(runClean(switchedOff));
        expect(decisionOf(state)?.status.kind).toBe("submitted");
        expect(state.switches.auto_discard).toBe(false);
    });

    it("leaves a post-riichi kan and its replacement draw's tsumo to the player, timed", () => {
        const { scenario } = loadSeatScenario("riichi_kan_seat_1");
        const run = runClean(scenario);
        const offered = stateAt(scenario, run, "kan offer");
        const display = playDisplay(offered, NO_PLAY_UI);

        expect(
            offered.table.players.find((player) => player.seat === offered.viewerSeat)?.isRiichi,
        ).toBe(true);
        expect([
            bySwitch(offered),
            display.actions.map((action) => action.label),
            display.tileIntents.size,
            display.countdown?.kind,
        ]).toEqual(["open", ["Kan"], 1, "running"]);
        expect(display.board?.players[0].hand.map((tile) => tile.state)).toEqual(
            Array(13).fill("waiting"),
        );
        const replacement = stateAt(scenario, run, "tsumo draw");
        expect(bySwitch(replacement)).toBe("open");
        expect(playDisplay(replacement, NO_PLAY_UI).actions.map((action) => action.label)).toEqual([
            "Tsumo",
        ]);
    });

    it("cancels a delayed riichi discard on disconnect", () => {
        const { scenario, transcript } = loadSeatScenario("own_turn_seat_1");
        const { [WIRE_KEY.AVAILABLE_ACTIONS]: _offers, ...plain } = receivedPayload(
            transcript,
            "tsumo draw",
        );
        const disconnected = branchAfter(scenario, "furiten", [
            received(13_000, plain, "plain"),
            { event: { at: 13_500, code: 1006, kind: "transport_closed", reason: "" } },
            { event: { at: 14_000, kind: "tick" } },
        ]);
        const state = lastState(runClean(disconnected));
        expect(decisionOf(state)).toBeNull();
        expect(state.automaticAnswer).toBeNull();
        expect(nextDeadline(state)).toBe(14_500);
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
        expect([bySwitch(resent), bySwitch(resentLate), resent.switches.no_calls]).toEqual([
            "open",
            "open",
            true,
        ]);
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

    it("answers a new wait first seen on a later reconnect whose snapshot names it", () => {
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
                event: { at: promptAt, kind: "server_message", raw: ronPrompt },
                label: "ron prompt",
            },
            {
                effects: stepEffects(scenario, "ron chosen"),
                event: { at: promptAt + AUTO_WIN_RON_HOLD_MS, kind: "tick" },
                label: "held answer",
            },
        ]);
        const run = runClean(missed);

        expect(bySwitch(stateAt(missed, run, "held answer"))).toBe("auto_win");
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
        expect([before.switches.no_calls, before.highestOpenedWaitId, decisionOf(before)]).toEqual([
            true,
            waitId,
            null,
        ]);
        expect([roundEnd.session.status, roundEnd.table.phase, roundConfirmOf(roundEnd)]).toEqual([
            "identifying",
            "round_ended",
            null,
        ]);
        expect([resent.switches.no_calls, bySwitch(resent)]).toEqual([true, "open"]);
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

        expect([ended.session.status, ended.table.phase]).toEqual(["ended", "in_round"]);
        expect([takesIntent(ended, toggle.intent), stepGameClient(ended, toggle)]).toEqual([
            false,
            { effects: [], state: { ...ended, now: 4000 } },
        ]);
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
        {
            [WIRE_KEY.AVAILABLE_ACTIONS]: [{ [WIRE_KEY.ACTION]: PLAYER_ACTION.KAN }],
            name: "a kan with no tile type",
        },
        {
            [WIRE_KEY.AVAILABLE_ACTIONS]: [
                { [WIRE_KEY.ACTION]: PLAYER_ACTION.RIICHI, [WIRE_KEY.TILES]: [] },
            ],
            name: "a riichi with an empty discard list",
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
            function drawOffering(offers: unknown): ReturnType<typeof stepGameClient> {
                return stepGameClient(switchedOn, {
                    at: 3200,
                    kind: "server_message",
                    raw: {
                        [WIRE_KEY.AVAILABLE_ACTIONS]: offers,
                        [WIRE_KEY.BANK_SECONDS]: 30,
                        [WIRE_KEY.PACKED_MOVE]: seat * NUM_TILES + drawnTile,
                        [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DRAW,
                        [WIRE_KEY.TILES_REMAINING]: 69,
                        [WIRE_KEY.WAIT_ID]: 999,
                    },
                });
            }

            const unreadable = drawOffering(aa);
            expect(unreadable.effects.map((effect) => effect.type)).toEqual([
                "report_protocol_failure",
                "send",
            ]);
            expect(unreadable.effects[1]).toEqual(sent(buildResyncMessage()));
            expect([decisionOf(unreadable.state), desyncOf(unreadable.state)?.cause]).toEqual([
                null,
                "unreadable_message",
            ]);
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

describe("keeping Auto win between rounds", () => {
    it("turns Auto win on with the setting, taking the open ron at once, and carries it alone past a deal and a snapshot that left the hand", () => {
        const { scenario } = loadSeatScenario("double_ron_seat_1");
        const switched = keptAnsweringRon(switchedOnBefore(scenario, "ron chosen", ["no_calls"]));
        const run = runClean(switched);
        const onlyAutoWin = { ...ALL_OFF, auto_win: true };

        expect(bySwitch(stateAt(switched, run, "ron chosen"))).toBe("auto_win");
        expect(stateAt(switched, run, "reconnected").switches).toEqual(onlyAutoWin);
        expect(stateAt(switched, run, "next round").switches).toEqual(onlyAutoWin);
    });

    it("leaves Auto win on when the setting turns off, until the next deal ends it", () => {
        const { scenario } = loadSeatScenario("double_ron_seat_1");
        const switched = keepToggledBefore(keptAnsweringRon(scenario), "ron chosen", {
            keep: false,
        });
        const run = runClean(switched);

        expect(stateAt(switched, run, "ron chosen").switches.auto_win).toBe(true);
        expect(stateAt(switched, run, "next round").switches).toEqual(ALL_OFF);
    });

    it("leaves Auto win off across a deal when the player turned it off with the setting on", () => {
        const { scenario } = loadSeatScenario("double_ron_seat_1");
        const switched = switchedOnBefore(keptAnsweringRon(scenario), "ron chosen", ["auto_win"]);

        expect(stateAt(switched, runClean(switched), "next round").switches).toEqual(ALL_OFF);
    });
});
