import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { t } from "@/i18n";
import { LobbySocket } from "@/lobby-socket";
import { OCCUPANCY } from "@/occupancy-errors";
import {
    JOIN_RETRY_DELAY_MS,
    MAX_JOIN_RETRIES,
    MAX_RECONNECT_ATTEMPTS,
    ROOM_ERROR_CODES,
    buildActionCallbacks,
    buildMessageHandlers,
    buildStatusHandler,
    describeRoomError,
    handleMessage,
    reconnectOnResume,
} from "@/room/handlers";
import { type LastTable, lastTableStore } from "@/room/last-table";
import { canAct, createRoomState, isConnectionLost } from "@/room/state";

function buildRoom() {
    const state = createRoomState();
    const rejoin = vi.fn();
    const handlers = buildMessageHandlers(state, vi.fn(), rejoin);
    const onStatus = buildStatusHandler(state, vi.fn(), rejoin);
    function loseConnection(): void {
        onStatus("disconnected");
    }
    return { handlers, loseConnection, rejoin, state };
}

function takeSeat(handlers: ReturnType<typeof buildRoom>["handlers"]): void {
    handleMessage(handlers, {
        can_start: false,
        is_owner: false,
        player_name: "Alice",
        players: [],
        type: "room_joined",
    });
}

describe("buildMessageHandlers", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    test("rejoins after a delay while the game starts, announcing it once", () => {
        const { handlers, rejoin, state } = buildRoom();

        handleMessage(handlers, { message: "room_transitioning", type: "error" });
        expect(rejoin).not.toHaveBeenCalled();
        vi.advanceTimersByTime(JOIN_RETRY_DELAY_MS);
        expect(rejoin).toHaveBeenCalledTimes(1);

        handleMessage(handlers, { message: "room_transitioning", type: "error" });
        vi.advanceTimersByTime(JOIN_RETRY_DELAY_MS);
        expect(rejoin).toHaveBeenCalledTimes(2);
        expect(state.chatMessages.map((entry) => entry.text)).toEqual(["The game is starting."]);
    });

    test("does not rejoin when a seated player is refused during the start", () => {
        const { handlers, rejoin, state } = buildRoom();
        takeSeat(handlers);

        handleMessage(handlers, { message: "room_transitioning", type: "error" });
        vi.advanceTimersByTime(JOIN_RETRY_DELAY_MS);

        expect(rejoin).not.toHaveBeenCalled();
        expect(state.chatMessages.map((entry) => entry.text)).toEqual([
            "You joined the table",
            "The game is starting.",
        ]);
    });

    test.each(["room_expired", "kicked_from_room"] as const)(
        "ends the page with the %s notice, not a reconnect, when the server closes the seat",
        (code) => {
            const { handlers, loseConnection, rejoin, state } = buildRoom();
            takeSeat(handlers);

            handleMessage(handlers, { message: code, type: "error" });
            loseConnection();
            vi.runAllTimers();

            expect(describeRoomError(state.pageError?.code)).toBe(t(`room.error.${code}`));
            expect(rejoin).not.toHaveBeenCalled();
        },
    );

    test("ends the page once the join retries run out", () => {
        const { handlers, rejoin, state } = buildRoom();

        for (let attempt = 0; attempt <= MAX_JOIN_RETRIES; attempt += 1) {
            handleMessage(handlers, { message: "room_transitioning", type: "error" });
            vi.advanceTimersByTime(JOIN_RETRY_DELAY_MS);
        }

        expect(rejoin).toHaveBeenCalledTimes(MAX_JOIN_RETRIES);
        expect(describeRoomError(state.pageError?.code)).toBe(
            "The game didn't start in time. Reload the page to try again.",
        );
    });

    test("does not reconnect through a retry scheduled before the page ended", () => {
        const { handlers, rejoin, state } = buildRoom();

        handleMessage(handlers, { message: "room_transitioning", type: "error" });
        handleMessage(handlers, { message: "room_not_found", type: "error" });
        vi.advanceTimersByTime(JOIN_RETRY_DELAY_MS);

        expect(rejoin).not.toHaveBeenCalled();
        expect(state.pageError?.code).toBe("room_not_found");
    });
});

describe("buildStatusHandler", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    test("reconnects a lost seat after a delay that doubles", () => {
        const { handlers, loseConnection, rejoin, state } = buildRoom();
        takeSeat(handlers);

        loseConnection();
        expect(state.connectionStatus).toBe("connecting");
        vi.advanceTimersByTime(1000);

        loseConnection();
        vi.advanceTimersByTime(1999);
        expect(rejoin).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(1);
        expect(rejoin).toHaveBeenCalledTimes(2);
    });

    test("takes the seat back without a join line and starts the delays over", () => {
        const { handlers, loseConnection, state } = buildRoom();
        takeSeat(handlers);

        loseConnection();
        vi.runOnlyPendingTimers();
        state.connectionStatus = "connected";
        expect(canAct(state)).toBe(false);
        takeSeat(handlers);

        expect(canAct(state)).toBe(true);
        expect(state.reconnectAttempts).toBe(0);
        expect(state.chatMessages.map((entry) => entry.text)).toEqual(["You joined the table"]);
    });

    test("shows the lost connection once the reconnects run out", () => {
        const { handlers, loseConnection, rejoin, state } = buildRoom();
        takeSeat(handlers);

        for (let attempt = 0; attempt <= MAX_RECONNECT_ATTEMPTS; attempt += 1) {
            loseConnection();
            vi.runOnlyPendingTimers();
        }

        expect(rejoin).toHaveBeenCalledTimes(MAX_RECONNECT_ATTEMPTS);
        expect(isConnectionLost(state)).toBe(true);
    });

    test("reconnects a seated page at once on resume, dropping the pending delay", () => {
        const { handlers, loseConnection, rejoin, state } = buildRoom();
        reconnectOnResume(state, rejoin);
        expect(rejoin).not.toHaveBeenCalled();
        takeSeat(handlers);

        loseConnection();
        reconnectOnResume(state, rejoin);
        vi.runOnlyPendingTimers();

        expect(rejoin).toHaveBeenCalledTimes(1);
    });
});

describe("the last table", () => {
    const host = { is_bot: false, is_owner: true, name: "Alice", ready: true };
    const guest = { is_bot: false, is_owner: false, name: "Bob", ready: true };
    const hardBot = { bot: "hard", is_bot: true, is_owner: false, name: "ai", ready: true };
    const tsumogiriBot = { ...hardBot, bot: "tsumogiri" };
    const hintsOn = { hints: true, live_delay_minutes: 5, timer: "10+20" };
    const hintsOff = { ...hintsOn, hints: false };

    function startTable(
        players: object[],
        finalTable: object,
        answerBeforeStart: Record<string, unknown> | null = null,
    ): void {
        const { handlers, state } = buildRoom();
        state.connectionStatus = "connected";
        state.socket = new LobbySocket(vi.fn(), vi.fn());
        vi.spyOn(state.socket, "send").mockReturnValue(true);
        const room = { can_start: true, players };
        handleMessage(handlers, {
            ...room,
            is_owner: true,
            player_name: "Alice",
            settings: { table: hintsOn },
            type: "room_joined",
        });
        buildActionCallbacks(state, vi.fn(), vi.fn()).handleStartGame();
        handleMessage(handlers, {
            ...room,
            settings: { table: finalTable },
            type: "settings_changed",
        });
        if (answerBeforeStart !== null) {
            handleMessage(handlers, answerBeforeStart);
        }
        handleMessage(handlers, {
            game_client_url: "/play",
            game_id: "game-1",
            game_ticket: "ticket-1",
            seat_version: 0,
            type: "game_starting",
            ws_url: "ws://game/ws/game-1",
        });
    }

    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        localStorage.clear();
        sessionStorage.clear();
    });

    test("is remembered with the bots the host started and the settings the game runs on", () => {
        startTable([host, hardBot, hardBot, tsumogiriBot], hintsOff);

        expect(lastTableStore.load()).toEqual({
            bots: { hard: 2 },
            table: hintsOff,
            tsumogiri: 1,
        });
    });

    test("is kept when a table with a guest or one a home page tile starts is started, or a start is refused", () => {
        const previous: LastTable = {
            bots: { medium: 3 },
            table: { hints: true, live_delay_minutes: 0, timer: "60+0" },
            tsumogiri: 0,
        };
        lastTableStore.save(previous);

        startTable([host, guest, hardBot, hardBot], hintsOff);
        expect(lastTableStore.load()).toEqual(previous);

        startTable([host, hardBot, hardBot, hardBot], hintsOn);
        expect(lastTableStore.load()).toEqual(previous);

        startTable([host, hardBot, hardBot, tsumogiriBot], hintsOff, {
            message: "bots_unavailable",
            type: "error",
        });
        expect(lastTableStore.load()).toEqual(previous);
    });
});

describe("buildActionCallbacks", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("leaves for the lobby without a history entry, so Back cannot take the seat again", () => {
        const navigate = vi.fn();

        buildActionCallbacks(createRoomState(), vi.fn(), navigate).handleLeaveRoom();

        expect(navigate).toHaveBeenCalledExactlyOnceWith("/", { replace: true });
    });
});

describe("describeRoomError", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("words every room error and occupancy code it handles without the generic fallback", () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const texts = [...ROOM_ERROR_CODES, ...Object.values(OCCUPANCY)].map(describeRoomError);

        expect(texts).not.toContain(t("room.error.unknown"));
        expect(new Set(texts).size).toBe(texts.length);
        expect(report).not.toHaveBeenCalled();
    });

    test("shows the generic failure for an unknown code and reports the code, never the code itself", () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const text = describeRoomError("server_exploded");

        expect(text).toBe("Something went wrong at this table.");
        expect(report).toHaveBeenCalledWith(
            "i18n error",
            expect.objectContaining({ key: "room.error.server_exploded" }),
        );
    });
});
