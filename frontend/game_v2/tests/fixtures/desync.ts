import {
    checkpointState,
    loadSeatScenario,
    receivedPayload,
} from "#tests/fixtures/seat-transcripts";
import {
    type ClientEffect,
    type LiveClient,
    type LiveEvent,
    stepGameClient,
} from "@/entities/client";
import { WIRE_KEY, buildResyncMessage } from "@/shared/protocol";

const SCENARIO = "own_turn_seat_1";

export const { transcript } = loadSeatScenario(SCENARIO);
export const SNAPSHOT = receivedPayload(transcript, "reconnected");
export const RESENT_DRAW = receivedPayload(transcript, "draw re-sent");
export const TURN_WAIT_ID = Number(RESENT_DRAW[WIRE_KEY.WAIT_ID]);
export const RESYNC: ClientEffect = { message: buildResyncMessage(), type: "send" };
export const AT = 3100;

/** The seat's turn as the transcript opened it, its draw at 3000, playing on an open socket. */
export function onTurn(): LiveClient {
    return checkpointState(SCENARIO, "first draw");
}

export function viewerTiles(state: LiveClient): readonly number[] {
    return state.table.players.find((player) => player.seat === state.viewerSeat)?.tiles ?? [];
}

/** Step `events` from `state`, returning the state after them and every effect they asked for. */
export function run(
    state: LiveClient,
    events: readonly LiveEvent[],
): { state: LiveClient; effects: ClientEffect[] } {
    let current = state;
    const effects: ClientEffect[] = [];
    for (const event of events) {
        const step = stepGameClient(current, event);
        current = step.state;
        effects.push(...step.effects);
    }
    return { effects, state: current };
}

export function sends(effects: readonly ClientEffect[]): ClientEffect[] {
    return effects.filter((effect) => effect.type === "send" || effect.type === "close_socket");
}

export function discardIntent(at: number, tileId: number): LiveEvent {
    return { at, intent: { tileId, type: "discard" }, kind: "intent" };
}

export function undecodable(at: number): LiveEvent {
    return { at, detail: "Received a non-binary frame", kind: "frame_undecodable" };
}
