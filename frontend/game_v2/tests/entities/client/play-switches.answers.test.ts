import { describe, expect, it } from "vitest";

import {
    ALL_OFF,
    bySwitch,
    promptPass,
    runClean,
    stateAt,
    stepAt,
    stepEffects,
} from "#tests/fixtures/play-switches";
import {
    answeredBySwitch,
    branchAfter,
    expecting,
    insertedAfter,
    loadSeatScenario,
    receivedPayload,
    switchedOnBefore,
} from "#tests/fixtures/seat-transcripts";
import {
    AUTO_WIN_RON_HOLD_MS,
    AUTO_WIN_TSUMO_HOLD_MS,
    type ClientEffect,
    NO_PLAY_UI,
    type ScenarioStep,
    type SeatScenario,
    decisionOf,
    nextDeadline,
    playDisplay,
    scenarioStateIndex,
    soundCues,
    timelineStates,
} from "@/entities/client";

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

describe("automatic answers", () => {
    it("Auto win takes the tsumo over Auto discard once its draw has shown; the press after sends nothing", () => {
        const { scenario } = loadSeatScenario("own_turn_seat_1");
        const switched = answeredBySwitch(
            switchedOnBefore(scenario, "furiten", ["auto_win", "auto_discard"]),
            { answer: "tsumo chosen", holdMs: AUTO_WIN_TSUMO_HOLD_MS, opens: "tsumo draw" },
        );
        const run = runClean(switched);
        const drawn = stateAt(switched, run, "tsumo draw");

        expect(bySwitch(drawn)).toBe("open");
        expect(nextDeadline(drawn)).toBe(
            stepAt(switched, "tsumo draw").at + AUTO_WIN_TSUMO_HOLD_MS,
        );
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
        expect(display.actions).toEqual([]);
        expect(display.decisionStanding).toBeNull();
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
