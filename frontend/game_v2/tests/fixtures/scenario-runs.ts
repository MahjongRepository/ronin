import { expect } from "vitest";

import { loadSeatScenario } from "#tests/fixtures/seat-transcripts";
import { type WirePayload } from "#tests/fixtures/wire";
import {
    type LiveClient,
    type ScenarioRun,
    type ScenarioStep,
    type SeatScenario,
    runSeatScenario,
    scenarioStateIndex,
    timelineStates,
} from "@/entities/client";

export const ANCHOR = loadSeatScenario("anchor_seat_1");
export const OWN_TURN = loadSeatScenario("own_turn_seat_1");
export const RECONNECT = loadSeatScenario("reconnect_seat_1");
export const DOUBLE_RON = loadSeatScenario("double_ron_seat_1");
export const HAKU = 126;

export function runClean(scenario: SeatScenario): ScenarioRun {
    const run = runSeatScenario(scenario);
    expect(run.mismatches).toEqual([]);
    return run;
}

export function stateAt(scenario: SeatScenario, run: ScenarioRun, label: string): LiveClient {
    return timelineStates(run.timeline)[scenarioStateIndex(scenario, label)];
}

export function lastState(run: ScenarioRun): LiveClient {
    return timelineStates(run.timeline).at(-1) ?? run.timeline.start;
}

export function lateError(at: number, raw: WirePayload, label: string): ScenarioStep {
    return { event: { at, kind: "server_message", raw }, label };
}

export function discardAt(at: number, tileId: number): ScenarioStep["event"] {
    return { at, intent: { tileId, type: "discard" }, kind: "intent" };
}

/** The table's seats as their known tiles, concealed count, then the tile ids of their discards. */
export function seatsAt(state: LiveClient): {
    readonly concealed: number;
    readonly discards: number[];
    readonly tiles: number;
}[] {
    return state.table.players.map((player) => ({
        concealed: player.concealedCount,
        discards: player.discards.map((discard) => discard.tileId),
        tiles: player.tiles.length,
    }));
}
