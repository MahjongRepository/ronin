import { assert, describe, expect, it } from "vitest";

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
    undecodable,
    viewerTiles,
} from "#tests/fixtures/desync";
import { HANDOFF, clientEvent } from "#tests/fixtures/scenario";
import { wireSessionError } from "#tests/fixtures/wire";
import {
    type ClientEffect,
    type LiveClient,
    type LiveEvent,
    MAX_RESYNC_REQUESTS,
    RESYNC_ANSWER_MS,
    decisionOf,
    desyncOf,
    nextDeadline,
} from "@/entities/client";
import {
    EVENT_TYPE,
    SESSION_ERROR_CODE,
    WIRE_KEY,
    buildDiscardAction,
    buildReconnectMessage,
} from "@/shared/protocol";

const { closed, message, opened, tick } = clientEvent;

const DROPPED_AT = 4000;
const OPENED_AT = 5001;
const LOST_AT = 5002;
const RECONNECT: ClientEffect = { message: buildReconnectMessage(HANDOFF), type: "send" };

function drawNotice(at: number): LiveEvent {
    return message(at, {
        [WIRE_KEY.SEAT]: 2,
        [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DRAW_NOTICE,
        [WIRE_KEY.TILES_REMAINING]: 68,
    });
}

/** The first draw's socket dropped and reopened, the RECONNECT sent and its snapshot frame undecodable. */
function lostWhileIdentifying(): LiveClient {
    const reopened = run(onTurn(), [
        closed(DROPPED_AT, 1006),
        tick(OPENED_AT - 1),
        opened(OPENED_AT),
    ]);
    expect(sends(reopened.effects)).toEqual([RECONNECT]);
    return run(reopened.state, [undecodable(LOST_AT), drawNotice(6000)]).state;
}

describe("stepGameClient - a late second snapshot", () => {
    it("replaces an expired decision the player left unanswered when its wait is opened again, timed afresh from the server's elapsed time", () => {
        const resentAt = AT + 100;
        const resynced = run(onTurn(), [
            message(AT, { [WIRE_KEY.EVENT_TYPE]: 999 }),
            message(resentAt, SNAPSHOT),
            message(resentAt, RESENT_DRAW),
        ]).state;
        const first = decisionOf(resynced);
        assert(first?.kind === "turn" && first.deadline !== null && first.baseDeadline !== null);
        const expired = run(resynced, [tick(first.deadline)]).state;
        const shift = first.deadline + 500 - resentAt;
        const reopened = run(expired, [message(resentAt + shift, RESENT_DRAW)]);

        expect(decisionOf(expired)?.status.kind).toBe("expired");
        expect([reopened.effects, decisionOf(reopened.state)]).toEqual([
            [],
            {
                ...first,
                baseDeadline: first.baseDeadline + shift,
                deadline: first.deadline + shift,
                openedAt: resentAt + shift,
            },
        ]);
    });

    it("keeps the answer the player sent to the first snapshot's wait when a second repeats it", () => {
        const desynced = run(onTurn(), [message(AT, { [WIRE_KEY.EVENT_TYPE]: 999 })]).state;
        const askedTwice = run(desynced, [tick(AT + RESYNC_ANSWER_MS)]);
        expect(sends(askedTwice.effects)).toEqual([RESYNC]);
        const first = run(askedTwice.state, [
            message(AT + 10_100, SNAPSHOT),
            message(AT + 10_100, RESENT_DRAW),
        ]).state;
        const [tile] = viewerTiles(first);
        const answered = run(first, [discardIntent(AT + 10_200, tile)]);
        expect(sends(answered.effects)).toEqual([
            { message: buildDiscardAction(tile, TURN_WAIT_ID), type: "send" },
        ]);

        const repeated = run(answered.state, [
            message(AT + 10_300, SNAPSHOT),
            message(AT + 10_300, RESENT_DRAW),
            discardIntent(AT + 10_400, tile),
        ]);
        expect(repeated.effects).toEqual([]);
        expect(decisionOf(repeated.state)?.status).toMatchObject({ kind: "submitted" });
    });
});

describe("stepGameClient - out of step while the reconnect identifies", () => {
    it("asks for a snapshot on the open socket once the reconnect's own goes unanswered, and is admitted by it", () => {
        const lost = lostWhileIdentifying();
        expect([lost.session?.status, desyncOf(lost)?.cause]).toEqual([
            "identifying",
            "undecodable_frame",
        ]);
        const due = LOST_AT + RESYNC_ANSWER_MS;
        expect(nextDeadline(lost)).toBe(due);

        const asked = run(lost, [tick(due - 1), tick(due)]);
        expect(sends(asked.effects)).toEqual([RESYNC]);
        const admitted = run(asked.state, [
            message(due + 100, SNAPSHOT),
            message(due + 100, RESENT_DRAW),
        ]);
        expect([admitted.state.session?.status, desyncOf(admitted.state)]).toEqual([
            "playing",
            null,
        ]);
        expect(decisionOf(admitted.state)).toMatchObject({ status: { kind: "open" } });
    });

    it("ends the page once its requests are spent on answers that never decode, whatever deltas arrive", () => {
        let state = lostWhileIdentifying();
        for (let request = 1; request <= MAX_RESYNC_REQUESTS; request += 1) {
            const due = nextDeadline(state) ?? 0;
            const asked = run(state, [tick(due), undecodable(due + 10), drawNotice(due + 20)]);
            expect(sends(asked.effects)).toEqual([RESYNC]);
            ({ state } = asked);
        }

        const spent = run(state, [tick(nextDeadline(state) ?? 0)]);
        expect(sends(spent.effects)).toEqual([{ type: "close_socket" }]);
        expect(spent.state.session).toMatchObject({ reason: { kind: "failed" }, status: "ended" });
        expect(nextDeadline(spent.state)).toBeNull();
    });

    it("resends the identity message when the server says the reopened socket holds no seat", () => {
        const lost = lostWhileIdentifying();
        const due = LOST_AT + RESYNC_ANSWER_MS;
        const refused = run(lost, [
            tick(due),
            message(due + 10, wireSessionError(SESSION_ERROR_CODE.NOT_IN_GAME)),
        ]);
        expect(refused.state.session).toMatchObject({ status: "identifying" });

        const resent = run(refused.state, [tick(nextDeadline(refused.state) ?? 0)]);
        expect(sends(resent.effects)).toEqual([RECONNECT]);
        const admitted = run(resent.state, [message(due + 2000, SNAPSHOT)]);
        expect([admitted.state.session?.status, desyncOf(admitted.state)]).toEqual([
            "playing",
            null,
        ]);
    });

    it("takes a rate limit while its request is outstanding as the request's, asking again when it comes due and never resending the identity", () => {
        const lost = lostWhileIdentifying();
        const due = LOST_AT + RESYNC_ANSWER_MS;
        const asked = run(lost, [tick(due)]);
        expect(sends(asked.effects)).toEqual([RESYNC]);

        const limited = run(asked.state, [
            message(due + 1, wireSessionError(SESSION_ERROR_CODE.RATE_LIMITED)),
        ]);
        expect([limited.effects, limited.state.session]).toEqual([[], asked.state.session]);
        const later = run(limited.state, [
            tick(due + 1001),
            tick(due + RESYNC_ANSWER_MS - 1),
            tick(due + RESYNC_ANSWER_MS),
        ]);
        expect(sends(later.effects)).toEqual([RESYNC]);
    });

    it("asks nothing while a session retry waits, then gives the resent identity's snapshot its time", () => {
        const lost = lostWhileIdentifying();
        const due = LOST_AT + RESYNC_ANSWER_MS;
        const later = run(lost, [
            message(due - 1, wireSessionError(SESSION_ERROR_CODE.RECONNECT_RETRY_LATER)),
        ]).state;
        const retryAt = nextDeadline(later) ?? 0;
        expect(retryAt).toBeGreaterThan(due);

        const waiting = run(later, [tick(due), tick(retryAt - 1)]);
        expect(sends(waiting.effects)).toEqual([]);
        const resent = run(waiting.state, [tick(retryAt)]);
        expect([sends(resent.effects), resent.state.resyncRequests]).toEqual([[RECONNECT], 0]);
        expect(nextDeadline(resent.state)).toBe(retryAt + RESYNC_ANSWER_MS);
    });
});
