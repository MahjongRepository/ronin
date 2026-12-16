import { render } from "lit-html";
import { assert, describe, expect, it } from "vitest";

import { RESYNC, run, sends, transcript, undecodable } from "#tests/fixtures/desync";
import { GAME_ID, HANDOFF, clientEvent } from "#tests/fixtures/scenario";
import {
    checkpointState,
    loadSeatScenario,
    receivedPayload,
} from "#tests/fixtures/seat-transcripts";
import { WIRE_GAME_JOINED, WIRE_GAME_STARTED, wireSessionError } from "#tests/fixtures/wire";
import {
    type ClientEffect,
    type LiveClient,
    type LiveEvent,
    MAX_RESYNC_REQUESTS,
    RESYNC_ANSWER_MS,
    desyncOf,
    nextDeadline,
    roundConfirmOf,
    serverSilenceLimitMs,
    startGameClient,
} from "@/entities/client";
import { TablePanelDisplay, tablePanel } from "@/entities/table";
import { CLIENT_MESSAGE_TYPE, SESSION_ERROR_CODE, WIRE_KEY } from "@/shared/protocol";

const { closed, message, opened, tick } = clientEvent;

function socketError(at: number): LiveEvent {
    return { at, detail: "", kind: "transport_error" };
}

/** Whether a send or close is anything but the JOIN_GAME a reopened socket identifies with. */
function isNoJoin(effect: ClientEffect): boolean {
    return (
        effect.type !== "send" ||
        effect.message[WIRE_KEY.EVENT_TYPE] !== CLIENT_MESSAGE_TYPE.JOIN_GAME
    );
}

describe("stepGameClient - a game's end its table refuses in step", () => {
    it("ends on the server's final scores when the game's end is the first sign of a missed round end, sending nothing", () => {
        const final = loadSeatScenario("final_round_seat_1").transcript;
        const gameEnd = message(5000, receivedPayload(final, "game end"));

        const ended = run(checkpointState("final_round_seat_1", "ron chosen"), [gameEnd]);
        const { session, table } = ended.state;
        expect(session).toMatchObject({ reason: { kind: "game_ended" }, status: "ended" });
        expect([
            table.phase,
            table.gameEndResult?.standings.length,
            table.roundEndResult,
            roundConfirmOf(ended.state),
            sends(ended.effects),
            table.inStep,
        ]).toEqual(["game_ended", 4, null, null, [], false]);
    });
});

describe("stepGameClient - desync around the game's start and end", () => {
    const FINAL = "final_round_seat_1";
    const finalRound = loadSeatScenario(FINAL).transcript;
    const finalRoundEnd = receivedPayload(finalRound, "round end");
    const gameEnd = receivedPayload(finalRound, "game end");

    function resultDealerName(state: LiveClient): string | null {
        const host = document.createElement("div");
        const panel = tablePanel(state.table, {
            bottomSeat: state.viewerSeat ?? 0,
            overGameEnd: true,
            page: 0,
            resultPresentation: "settled",
            viewerFuriten: state.furiten,
            viewerSeat: state.viewerSeat,
        });
        assert(panel !== null);
        render(TablePanelDisplay(panel), host);
        expect(host.querySelector(".round-end-result")).not.toBeNull();
        const east = [...host.querySelectorAll(".round-end-result__seat")].find(
            (seat) =>
                seat.querySelector(".round-end-result__score-wind-name")?.textContent === "East",
        );
        return east?.querySelector(".round-end-result__score-name")?.textContent ?? null;
    }

    it("ends on the server's last result and final scores out of step, the result read from the server alone", () => {
        const inStep = checkpointState(FINAL, "game end");
        const dealer = resultDealerName(inStep);
        expect([inStep.table.inStep, dealer === null]).toEqual([true, false]);
        const desynced = run(checkpointState(FINAL, "ron chosen"), [
            message(5000, { [WIRE_KEY.EVENT_TYPE]: 999 }),
        ]).state;

        const ended = run(desynced, [message(5000, finalRoundEnd), message(5000, gameEnd)]);
        expect(ended.state.session).toMatchObject({
            reason: { kind: "game_ended" },
            status: "ended",
        });
        expect([ended.state.table.phase, ended.state.showsLastResult]).toEqual([
            "game_ended",
            true,
        ]);
        const stale = { ...ended.state, table: { ...ended.state.table, dealerSeat: 3 } };
        expect([ended.state.table.inStep, resultDealerName(stale)]).toEqual([false, dealer]);
    });

    it("never shows an earlier hand's result as the last one when the page lost step after it", () => {
        const RECONNECT_GAME = "game_end_reconnect_seat_1";
        const reconnectGame = loadSeatScenario(RECONNECT_GAME).transcript;
        const earlier = checkpointState(RECONNECT_GAME, "kyuushu round end");
        expect(earlier.table.roundEndResult).not.toBeNull();

        const ended = run(earlier, [
            message(5100, { [WIRE_KEY.EVENT_TYPE]: 999 }),
            message(5200, {
                ...receivedPayload(reconnectGame, "last round end"),
                [WIRE_KEY.RESULT_TYPE]: 99,
            }),
            message(5200, receivedPayload(reconnectGame, "game end")),
        ]);
        expect(ended.state.session).toMatchObject({ reason: { kind: "game_ended" } });
        expect([ended.state.table.roundEndResult, ended.state.showsLastResult]).toEqual([
            null,
            false,
        ]);
        expect(ended.state.table.inStep).toBe(false);
    });

    it("marks the ledger incomplete when the last round end itself could not be read", () => {
        const lost = run(checkpointState(FINAL, "ron chosen"), [
            message(5000, { [WIRE_KEY.EVENT_TYPE]: 999 }),
        ]).state;

        const ended = run(lost, [
            message(5000, { ...finalRoundEnd, [WIRE_KEY.RESULT_TYPE]: 99 }),
            message(5000, gameEnd),
        ]);
        expect(ended.state.session).toMatchObject({
            reason: { kind: "game_ended" },
            status: "ended",
        });
        expect([ended.state.table.phase, ended.state.table.roundEndResult]).toEqual([
            "game_ended",
            null,
        ]);
        expect(ended.state.table.inStep).toBe(false);
    });
});

/** A joined seat out of step before the game started, its resync request refused as the game has not started. */
function refusedBeforeStart(): { state: LiveClient; effects: ClientEffect[] } {
    return run(startGameClient(GAME_ID, HANDOFF, 0).state, [
        opened(0),
        message(0, WIRE_GAME_JOINED),
        message(100, { [WIRE_KEY.EVENT_TYPE]: 999 }),
        message(120, wireSessionError(SESSION_ERROR_CODE.GAME_NOT_STARTED)),
    ]);
}

/**
 * The seat after its socket drops at `at` and reopens, joined again with JOIN_GAME and admitted, a resync answer's wait
 * later; the effects follow those it had.
 */
function rejoinedAfterDrop(
    before: { state: LiveClient; effects: ClientEffect[] },
    at: number,
): { state: LiveClient; effects: ClientEffect[] } {
    const dropped = run(before.state, [closed(at, 1006)]);
    const retryAt = nextDeadline(dropped.state) ?? 0;
    const rejoined = run(dropped.state, [
        tick(retryAt),
        opened(retryAt),
        message(retryAt, WIRE_GAME_JOINED),
        tick(retryAt + RESYNC_ANSWER_MS),
    ]);
    return {
        effects: [...before.effects, ...dropped.effects, ...rejoined.effects],
        state: rejoined.state,
    };
}

describe("stepGameClient - desync before the game starts", () => {
    it("asks again only once the game starts when the server says it has not, so a long wait for the players spends no requests", () => {
        const refused = refusedBeforeStart();
        const waited = run(refused.state, [socketError(60_000), tick(120_000)]);
        const started = run(waited.state, [
            message(120_000, receivedPayload(transcript, "game started")),
        ]);

        expect(sends(refused.effects).slice(1)).toEqual([RESYNC]);
        expect([waited.effects, nextDeadline(waited.state)]).toEqual([[], null]);
        expect([sends(started.effects), started.state.resyncRequests]).toEqual([[RESYNC], 2]);
    });

    it("keeps a game start's timer settings while out of step, so the socket waits through a long start confirm", () => {
        const timer = {
            [WIRE_KEY.BANK_SECONDS]: 20,
            [WIRE_KEY.GAME_START_CONFIRM]: 240,
            [WIRE_KEY.MAX_BANK_SECONDS]: 20,
            [WIRE_KEY.ROUND_ADVANCE_TIMEOUT]: 15,
            [WIRE_KEY.BASE_TURN_SECONDS]: 5,
        };
        const started = run(refusedBeforeStart().state, [
            message(500, {
                ...WIRE_GAME_STARTED,
                [WIRE_KEY.SEAT]: 0,
                [WIRE_KEY.TIMER_SETTINGS]: timer,
            }),
        ]);

        expect(serverSilenceLimitMs(started.state)).toBe(265_000);
    });

    it("forgets the answered request with the socket, so a rate limit of the reopened socket's JOIN retries the identity", () => {
        const reopened = run(refusedBeforeStart().state, [
            closed(500, 1006),
            tick(1500),
            opened(1501),
        ]);
        const limited = run(reopened.state, [
            message(1502, wireSessionError(SESSION_ERROR_CODE.RATE_LIMITED)),
        ]);

        const { session } = limited.state;
        assert(session.status === "identifying");

        expect(desyncOf(reopened.state)?.request.kind).toBe("on_game_message");
        expect(session.sessionRetryAt).toBeGreaterThan(1502);
        expect(sends(limited.effects)).toEqual([]);
    });

    it("waits for the snapshot again once a JOIN_GAME turns into RECONNECT, asking when that snapshot goes unanswered", () => {
        const reconnecting = run(startGameClient(GAME_ID, HANDOFF, 0).state, [
            opened(0),
            undecodable(1),
            message(2, wireSessionError(SESSION_ERROR_CODE.JOIN_GAME_ALREADY_STARTED)),
            undecodable(3),
        ]);
        const unanswered = run(reconnecting.state, [tick(10_003)]);

        expect(desyncOf(reconnecting.state)?.request).toEqual({
            due: 10_002,
            kind: "awaiting_snapshot",
        });
        expect(nextDeadline(reconnecting.state)).toBe(10_002);
        expect(sends(unanswered.effects)).toEqual([RESYNC]);
    });

    it("spends no request on a JOIN_GAME's answer however often the socket drops before the game starts, asking as it starts", () => {
        const drops = Array.from({ length: MAX_RESYNC_REQUESTS }, (_unused, index) => index + 1);
        const { effects, state } = drops.reduce(
            (before, drop) => rejoinedAfterDrop(before, drop * 60_000),
            refusedBeforeStart(),
        );
        const resent = sends(effects.slice(refusedBeforeStart().effects.length)).filter(isNoJoin);
        const started = run(state, [
            message(400_000, { ...WIRE_GAME_STARTED, [WIRE_KEY.SEAT]: 0 }),
        ]);

        expect([resent, state.resyncRequests, desyncOf(state)?.request.kind]).toEqual([
            [],
            1,
            "on_game_message",
        ]);
        expect([sends(started.effects), started.state.resyncRequests]).toEqual([[RESYNC], 2]);
    });
});
