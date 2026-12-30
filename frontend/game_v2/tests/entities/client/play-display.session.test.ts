import { describe, expect, it } from "vitest";

import { clientEvent, clientScenario } from "#tests/fixtures/scenario";
import {
    WIRE_GAME_JOINED,
    WIRE_GAME_RECONNECTED,
    WIRE_GAME_STARTED,
    WIRE_ROUND_STARTED,
    wireGameError,
    wireRoundEnd,
    wireSessionError,
} from "#tests/fixtures/wire";
import {
    type LiveClient,
    NO_PLAY_UI,
    desyncOf,
    nextDeadline,
    playDisplay,
    stepPlayUi,
    takesIntent,
} from "@/entities/client";
import { WIRE_KEY } from "@/shared/protocol";

function noticeKinds(state: LiveClient): string[] {
    return playDisplay(state, NO_PLAY_UI).notices.map((notice) => notice.kind);
}

function playingScenario(): ReturnType<typeof clientScenario> {
    const scenario = clientScenario();
    scenario.step(clientEvent.opened(0));
    scenario.step(clientEvent.message(0, WIRE_GAME_JOINED));
    scenario.step(clientEvent.message(0, WIRE_GAME_STARTED));
    scenario.step(clientEvent.message(0, WIRE_ROUND_STARTED));
    return scenario;
}

/** A playing seat that confirmed, at `at`, the round end owed by wait id 5, so a refusal can name that request. */
function confirmSentScenario(at: number): ReturnType<typeof clientScenario> {
    const scenario = playingScenario();
    scenario.step(clientEvent.message(0, wireRoundEnd(5)));
    scenario.step(clientEvent.confirm(at));
    return scenario;
}

describe("playDisplay notices", () => {
    it("shows a dropped connection until the snapshot, then that the seat is back for 3 s", () => {
        const scenario = playingScenario();
        const shown: string[][] = [];
        for (const event of [
            clientEvent.closed(100, 1006),
            clientEvent.tick(1100),
            clientEvent.opened(1200),
            clientEvent.message(1300, WIRE_GAME_RECONNECTED),
            clientEvent.tick(4299),
            clientEvent.tick(4300),
        ]) {
            scenario.step(event);
            shown.push(noticeKinds(scenario.state));
        }

        const lost = ["connection"];
        expect(shown).toEqual([lost, lost, lost, ["reconnected"], ["reconnected"], []]);
    });

    it("tells of a restarted server waiting for its players, taking no sticker, until a snapshot names no wait", () => {
        const scenario = playingScenario();
        const sticker = { sticker: 1, type: "send_sticker" } as const;
        const waiting = { ...WIRE_GAME_RECONNECTED, [WIRE_KEY.RETURN_WAIT]: 600 };

        scenario.step(clientEvent.message(100, waiting));
        expect(noticeKinds(scenario.state)).toEqual(["connection"]);
        expect(takesIntent(scenario.state, sticker)).toBe(false);
        scenario.step(clientEvent.message(200, WIRE_GAME_RECONNECTED));
        expect(noticeKinds(scenario.state)).toEqual([]);
        expect(takesIntent(scenario.state, sticker)).toBe(true);
    });

    it("shows a refused move or a rate-limited one of the sent request until it expires, but never a stale one", () => {
        const scenario = confirmSentScenario(4000);

        scenario.step(clientEvent.message(4100, wireGameError("stale_action", 5)));
        expect(noticeKinds(scenario.state)).toEqual([]);
        scenario.step(clientEvent.message(4200, wireGameError("invalid_action", 5)));
        expect(noticeKinds(scenario.state)).toEqual(["refused"]);
        expect(nextDeadline(scenario.state)).toBe(8200);
        scenario.step(clientEvent.confirm(4250));
        scenario.step(clientEvent.message(4300, wireSessionError("rate_limited", 5)));
        expect(noticeKinds(scenario.state)).toEqual(["refused"]);
        scenario.step(clientEvent.tick(8300));
        expect(noticeKinds(scenario.state)).toEqual([]);
        expect(nextDeadline(scenario.state)).toBeNull();
    });

    it("keeps a server message it cannot read on the board until a reconnect's snapshot rebuilds the table", () => {
        const scenario = playingScenario();

        scenario.step(clientEvent.message(100, { [WIRE_KEY.EVENT_TYPE]: 999 }));
        scenario.step(clientEvent.message(200, { [WIRE_KEY.EVENT_TYPE]: 999 }));
        expect(noticeKinds(scenario.state)).toEqual(["unread"]);
        expect(desyncOf(scenario.state)?.unreadMessages).toBe(2);
        scenario.step(clientEvent.closed(300, 1006));
        scenario.step(clientEvent.tick(1300));
        scenario.step(clientEvent.opened(1400));
        scenario.step(clientEvent.message(1500, WIRE_GAME_RECONNECTED));

        expect(noticeKinds(scenario.state)).toEqual(["reconnected"]);
    });

    it("blocks the board with why a kick ended the session, dropping its notices, and leaves without asking", () => {
        const scenario = confirmSentScenario(50);
        scenario.step(clientEvent.message(100, wireGameError("invalid_action", 5)));
        expect(noticeKinds(scenario.state)).toEqual(["refused"]);

        scenario.step(clientEvent.closed(200, 1008));
        const display = playDisplay(scenario.state, {
            ...NO_PLAY_UI,
            confirmingLeave: true,
        });

        expect(display.failure).toEqual({
            detail: "game.failure.removed_detail",
            reload: false,
            title: "game.status.removed",
        });
        expect(display.overlay).toEqual({
            blocksBoard: true,
            panel: { failure: display.failure, kind: "failure" },
        });
        expect(display.notices).toEqual([]);
        expect(display.leave).toEqual({
            command: { intent: { type: "leave" }, kind: "intent" },
            confirming: false,
        });
    });
});

describe("playDisplay leave", () => {
    it("asks before leaving a held seat, and the player can take the question back", () => {
        const { state } = playingScenario();
        const asked = stepPlayUi(state, NO_PLAY_UI, { kind: "ask_leave" });

        expect(playDisplay(state, NO_PLAY_UI).leave).toEqual({
            command: { kind: "ask_leave" },
            confirming: false,
        });
        expect(playDisplay(state, asked).leave.confirming).toBe(true);
        expect(stepPlayUi(state, asked, { kind: "cancel_leave" })).toEqual(NO_PLAY_UI);
    });
});

describe("playDisplay failure", () => {
    it("tells a seat taken over by another connection from a refused resume, offering a reload only where it helps", () => {
        const failures = [
            clientEvent.closed(100, 4002),
            clientEvent.message(100, wireSessionError("reconnect_already_active")),
            clientEvent.message(100, wireSessionError("reconnect_no_session")),
        ].map((event) => {
            const scenario = playingScenario();
            scenario.step(event);
            const { failure } = playDisplay(scenario.state, NO_PLAY_UI);
            return [failure?.title, failure?.reload];
        });

        expect(failures).toEqual([
            ["game.failure.opened_elsewhere", false],
            ["game.failure.session_error", true],
            ["game.failure.unavailable", true],
        ]);
    });
});
