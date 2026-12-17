import { describe, expect, it } from "vitest";

import {
    AT,
    RESENT_DRAW,
    RESYNC,
    SNAPSHOT,
    TURN_WAIT_ID,
    discardIntent,
    onTurn,
    run,
    sends,
    viewerTiles,
} from "#tests/fixtures/desync";
import { HANDOFF, clientEvent } from "#tests/fixtures/scenario";
import {
    checkpointState,
    loadSeatScenario,
    receivedPayload,
} from "#tests/fixtures/seat-transcripts";
import { type WirePayload, wireNumberList, wirePayloadList } from "#tests/fixtures/wire";
import {
    type DesyncCause,
    type LiveClient,
    type LiveEvent,
    MAX_RESYNC_REQUESTS,
    RESYNC_ANSWER_MS,
    decisionOf,
    desyncOf,
    nextDeadline,
    roundConfirmOf,
    stepGameClient,
} from "@/entities/client";
import {
    EVENT_TYPE,
    NUM_TILES,
    WIRE_KEY,
    buildDiscardAction,
    buildReconnectMessage,
} from "@/shared/protocol";

const { closed, message, opened, tick } = clientEvent;

/** A discard by the viewer's seat of a tile its hand, known whole, does not hold: a table step that throws. */
function impossibleDiscard(state: LiveClient): WirePayload {
    const seat = state.viewerSeat ?? 0;
    const tileId = [...Array.from({ length: NUM_TILES }).keys()].find(
        (candidate) => !viewerTiles(state).includes(candidate),
    );
    return {
        [WIRE_KEY.PACKED_MOVE]: seat * NUM_TILES + (tileId ?? 0),
        [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DISCARD,
    };
}

interface FailureCase {
    readonly name: string;
    readonly cause: DesyncCause;
    readonly detail: string;
    readonly event: (state: LiveClient) => LiveEvent;
}

const FAILURES: readonly FailureCase[] = [
    {
        cause: "unreadable_message",
        detail: "Unknown game event type",
        event: () => message(AT, { [WIRE_KEY.EVENT_TYPE]: 999 }),
        name: "a message that does not parse",
    },
    {
        cause: "undecodable_frame",
        detail: "non-binary",
        event: () => ({ at: AT, detail: "Received a non-binary frame", kind: "frame_undecodable" }),
        name: "a frame that does not decode",
    },
    {
        cause: "impossible_state",
        detail: "not found in hand",
        event: (state) => message(AT, impossibleDiscard(state)),
        name: "a table step that throws",
    },
];

const SNAPSHOT_SEATS = wirePayloadList(SNAPSHOT, WIRE_KEY.PLAYER_STATES);
const OWN_TILES = wireNumberList(SNAPSHOT, WIRE_KEY.MY_TILES);

/** The snapshot with one seat's state left out, the others as the server sent them. */
function withoutSeatState(seat: number): WirePayload {
    return {
        ...SNAPSHOT,
        [WIRE_KEY.PLAYER_STATES]: SNAPSHOT_SEATS.filter((state) => state[WIRE_KEY.SEAT] !== seat),
    };
}

const INCOMPLETE_SNAPSHOTS: readonly { name: string; payload: WirePayload }[] = [
    { name: "that does not parse", payload: { ...SNAPSHOT, [WIRE_KEY.MY_TILES]: "not tiles" } },
    { name: "missing a seat's state", payload: withoutSeatState(2) },
    {
        name: "whose own hand misses a tile",
        payload: { ...SNAPSHOT, [WIRE_KEY.MY_TILES]: OWN_TILES.slice(1) },
    },
];

const DOUBLE_RON_END = receivedPayload(
    loadSeatScenario("double_ron_seat_1").transcript,
    "round end",
);

describe("stepGameClient - desync", () => {
    it.each(FAILURES)(
        "puts the client out of step on $name: it reports it, asks once for a snapshot and answers nothing",
        ({ cause, detail, event }) => {
            const turn = onTurn();
            const [tile] = viewerTiles(turn);

            const failed = stepGameClient(turn, event(turn));
            expect(failed.effects.map((effect) => effect.type)).toEqual([
                "report_protocol_failure",
                "send",
            ]);
            expect(failed.effects[1]).toEqual(RESYNC);
            expect(desyncOf(failed.state)).toMatchObject({
                cause,
                detail: expect.stringContaining(detail),
                request: { due: AT + RESYNC_ANSWER_MS, kind: "sent" },
                since: AT,
            });
            expect(decisionOf(failed.state)).toBeNull();
            expect(failed.state.resyncRequests).toBe(1);
            expect(desyncOf(failed.state)?.unreadMessages).toBe(1);
            expect(stepGameClient(failed.state, discardIntent(AT + 10, tile)).effects).toEqual([]);
            expect(failed.state.session).toBe(turn.session);
        },
    );

    it("stays in step past a session message of a type it does not know, its turn still open", () => {
        const turn = onTurn();
        const { effects, state } = stepGameClient(
            turn,
            message(AT, { [WIRE_KEY.SESSION_TYPE]: "a_newer_servers_type" }),
        );

        expect(effects).toEqual([]);
        expect(state.sync).toEqual(turn.sync);
        expect(decisionOf(state)).toEqual(decisionOf(turn));
    });

    it("drops a delta while out of step, leaving the table it lost step on", () => {
        const desynced = run(onTurn(), [message(AT, { [WIRE_KEY.EVENT_TYPE]: 999 })]).state;

        const dropped = run(desynced, [
            message(AT + 50, {
                [WIRE_KEY.SEAT]: 2,
                [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DRAW_NOTICE,
                [WIRE_KEY.TILES_REMAINING]: 68,
            }),
        ]);
        expect(dropped.effects).toEqual([]);
        expect(dropped.state.table).toBe(desynced.table);
        expect(desyncOf(dropped.state)).toBe(desyncOf(desynced));
    });

    it("takes the snapshot and the re-sent wait, back in step, and answers again, its seen wait kept", () => {
        const desynced = run(onTurn(), [message(AT, { [WIRE_KEY.EVENT_TYPE]: 999 })]).state;

        const resynced = run(desynced, [
            message(AT + 100, SNAPSHOT),
            message(AT + 100, RESENT_DRAW),
        ]);
        expect(resynced.effects).toEqual([]);
        expect(desyncOf(resynced.state)).toBeNull();
        expect(decisionOf(resynced.state)).toMatchObject({
            kind: "turn",
            status: { kind: "open" },
            waitId: TURN_WAIT_ID,
        });
        expect(resynced.state.highestOpenedWaitId).toBe(TURN_WAIT_ID);
        const [tile] = viewerTiles(resynced.state);
        expect(stepGameClient(resynced.state, discardIntent(AT + 200, tile)).effects).toEqual([
            { message: buildDiscardAction(tile, TURN_WAIT_ID), type: "send" },
        ]);
    });

    it.each(INCOMPLETE_SNAPSHOTS)(
        "ends the page as failed, still out of step and closing its socket, on a snapshot $name",
        ({ payload }) => {
            const desynced = run(onTurn(), [message(AT, { [WIRE_KEY.EVENT_TYPE]: 999 })]).state;

            const failed = run(desynced, [message(AT + 100, payload)]);
            expect(sends(failed.effects)).toEqual([{ type: "close_socket" }]);
            expect(failed.state.session).toMatchObject({
                reason: { kind: "failed" },
                status: "ended",
            });
            expect(desyncOf(failed.state)).toMatchObject({
                cause: "unreadable_message",
                since: AT,
            });
            expect(failed.state.table).toBe(desynced.table);
            expect(nextDeadline(failed.state)).toBeNull();
        },
    );

    it("records a loss of step when the snapshot that ends the page came while it was in step", () => {
        const failed = run(onTurn(), [message(AT, withoutSeatState(2))]);

        expect(failed.state.session).toMatchObject({ reason: { kind: "failed" } });
        expect(desyncOf(failed.state)).toMatchObject({ cause: "unreadable_message", since: AT });
        expect(failed.state.table.inStep).toBe(false);
    });

    it("puts the client out of step on a round end where a seat's score is missing, opening no confirm", () => {
        const payload = { ...DOUBLE_RON_END, [WIRE_KEY.SCORES]: { "0": 250, "1": 250, "3": 250 } };
        const lost = run(checkpointState("double_ron_seat_1", "ron chosen"), [
            message(5500, payload),
        ]);
        expect(desyncOf(lost.state)).toMatchObject({ cause: "unreadable_message" });
        expect(roundConfirmOf(lost.state)).toBeNull();
        expect(lost.state.table.phase).toBe("in_round");
    });

    it("asks again when its request goes unanswered past its due time", () => {
        const desynced = run(onTurn(), [message(AT, { [WIRE_KEY.EVENT_TYPE]: 999 })]).state;
        const due = AT + RESYNC_ANSWER_MS;
        expect(nextDeadline(desynced)).toBeLessThanOrEqual(due);

        const early = run(desynced, [tick(due - 1)]);
        expect(sends(early.effects)).toEqual([]);
        const late = run(early.state, [tick(due)]);
        expect(sends(late.effects)).toEqual([RESYNC]);
        expect(late.state.resyncRequests).toBe(2);
        expect(desyncOf(late.state)?.request).toEqual({
            due: due + RESYNC_ANSWER_MS,
            kind: "sent",
        });
    });

    it("ends the page once it lost step more often than its budget, however many snapshots rebuilt it", () => {
        let state = onTurn();
        for (let attempt = 1; attempt <= MAX_RESYNC_REQUESTS; attempt += 1) {
            const at = AT + attempt * 1000;
            const recovered = run(state, [
                message(at, { [WIRE_KEY.EVENT_TYPE]: 999 }),
                message(at + 100, SNAPSHOT),
            ]);
            expect(sends(recovered.effects)).toEqual([RESYNC]);
            expect(desyncOf(recovered.state)).toBeNull();
            state = recovered.state;
        }

        const failed = run(state, [message(AT + 10_000, { [WIRE_KEY.EVENT_TYPE]: 999 })]);
        expect(sends(failed.effects)).toEqual([{ type: "close_socket" }]);
        expect(failed.state.session).toMatchObject({ reason: { kind: "failed" }, status: "ended" });
    });

    it("forgets its request when the socket drops, the reconnect's snapshot rebuilding it with no request more", () => {
        const desynced = run(onTurn(), [message(AT, { [WIRE_KEY.EVENT_TYPE]: 999 })]).state;

        const dropped = run(desynced, [closed(AT + 100, 1006)]);
        expect(desyncOf(dropped.state)?.request).toEqual({ kind: "unsent" });
        const retryAt = nextDeadline(dropped.state) ?? 0;
        const reconnected = run(dropped.state, [
            tick(retryAt),
            opened(retryAt),
            message(retryAt, SNAPSHOT),
        ]);
        expect(sends(reconnected.effects)).toEqual([
            { message: buildReconnectMessage(HANDOFF), type: "send" },
        ]);
        expect(desyncOf(reconnected.state)).toBeNull();
        expect(reconnected.state.resyncRequests).toBe(1);
        expect(reconnected.state.session).toMatchObject({ status: "playing" });
    });
});
