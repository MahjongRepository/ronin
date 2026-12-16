import { expect } from "vitest";

import {
    type ClientEffect,
    type LiveClient,
    type ScenarioRun,
    type ScenarioStep,
    type SeatScenario,
    decisionOf,
    runSeatScenario,
    scenarioStateIndex,
    timelineStates,
} from "@/entities/client";
import {
    type ClientMessage,
    NUM_TILES,
    WIRE_KEY,
    buildDiscardAction,
    buildPassAction,
} from "@/shared/protocol";

export const ALL_OFF = { auto_discard: false, auto_win: false, no_calls: false };

export function runClean(scenario: SeatScenario): ScenarioRun {
    const run = runSeatScenario(scenario);
    expect(run.mismatches).toEqual([]);
    return run;
}

export function stateAt(scenario: SeatScenario, run: ScenarioRun, label: string): LiveClient {
    return timelineStates(run.timeline)[scenarioStateIndex(scenario, label)];
}

export function stepAt(scenario: SeatScenario, label: string): ScenarioStep["event"] {
    return scenario.steps[scenarioStateIndex(scenario, label) - 1].event;
}

export function stepEffects(scenario: SeatScenario, label: string): readonly ClientEffect[] {
    return scenario.steps[scenarioStateIndex(scenario, label) - 1].effects ?? [];
}

export function lastState(run: ScenarioRun): LiveClient {
    return timelineStates(run.timeline).at(-1) ?? run.timeline.start;
}

export function bySwitch(state: LiveClient): unknown {
    const status = decisionOf(state)?.status;
    return status?.kind === "submitted" ? status.bySwitch : status?.kind;
}

export function sent(message: ClientMessage): ClientEffect {
    return { message, type: "send" };
}

export function received(at: number, raw: Record<string, unknown>, label: string): ScenarioStep {
    return { event: { at, kind: "server_message", raw }, label };
}

/** The discard of the tile a draw's payload drew, on its wait: what Auto discard sends, written by hand. */
export function drawnDiscard(draw: Readonly<Record<string, unknown>>): ClientEffect {
    return sent(
        buildDiscardAction(
            Number(draw[WIRE_KEY.PACKED_MOVE]) % NUM_TILES,
            Number(draw[WIRE_KEY.WAIT_ID]),
        ),
    );
}

/** The pass of the prompt a payload carries, on its wait: what No calls sends, written by hand. */
export function promptPass(prompt: Readonly<Record<string, unknown>>): ClientEffect {
    return sent(buildPassAction(Number(prompt[WIRE_KEY.WAIT_ID])));
}
