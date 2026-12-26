import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { FakeWebSocket, buildSession, loseConnection } from "@/__tests__/test-helpers";
import { FOUR_PLAYER, type GameMode, SANMA } from "@/game-modes";
import { t } from "@/i18n";
import { LobbySocket } from "@/lobby-socket";
import { handleMessage } from "@/message-handlers";
import { describeRoomError } from "@/room/errors";
import {
    JOIN_RETRY_DELAY_MS,
    MAX_JOIN_RETRIES,
    buildActionCallbacks,
    buildMessageHandlers,
    buildStatusHandler,
    createRoomTimers,
} from "@/room/handlers";
import { type LastTable, lastTableStore } from "@/room/last-table";
import { canAct, createRoomState, hasEnded, isConnectionLost } from "@/room/state";
import { MAX_RECONNECT_ATTEMPTS, RECONNECT_FIRST_DELAY_MS } from "@/socket-session";
import { STANDARD_TABLE } from "@/table-settings";

function buildRoom(mode: GameMode = FOUR_PLAYER) {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const state = createRoomState(true, null, null, mode);
    const timers = createRoomTimers();
    const session = buildSession({
        hasEnded: () => hasEnded(state),
        onStatus: buildStatusHandler(state, vi.fn()),
    });
    const handlers = buildMessageHandlers(state, vi.fn(), session, timers);
    session.connect();
    const rejoin = vi.spyOn(LobbySocket.prototype, "connect").mockClear();
    return { handlers, rejoin, session, state, timers };
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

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
        expect(state.chatMessages.map((entry) => entry.text)).toEqual([
            t("room.error.room_transitioning"),
        ]);
    });

    test("does not rejoin when a seated player is refused during the start", () => {
        const { handlers, rejoin, state } = buildRoom();
        takeSeat(handlers);

        handleMessage(handlers, { message: "room_transitioning", type: "error" });
        vi.advanceTimersByTime(JOIN_RETRY_DELAY_MS);

        expect(rejoin).not.toHaveBeenCalled();
        expect(state.chatMessages.map((entry) => entry.text)).toEqual([
            t("room.chat.you_joined"),
            t("room.error.room_transitioning"),
        ]);
    });

    test.each(["room_expired", "kicked_from_room"] as const)(
        "ends the page with the %s notice, not a reconnect, when the server closes the seat",
        (code) => {
            const { handlers, rejoin, state } = buildRoom();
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
            t("room.error.join_retries_exhausted"),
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
        const { handlers, rejoin, state } = buildRoom();
        takeSeat(handlers);

        loseConnection();
        expect(state.connectionStatus).toBe("connecting");
        vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS);

        loseConnection();
        vi.advanceTimersByTime(2 * RECONNECT_FIRST_DELAY_MS - 1);
        expect(rejoin).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(1);
        expect(rejoin).toHaveBeenCalledTimes(2);
    });

    test("takes the seat back without a join line and starts the delays over", () => {
        const { handlers, rejoin, state } = buildRoom();
        takeSeat(handlers);

        loseConnection();
        vi.runOnlyPendingTimers();
        state.connectionStatus = "connected";
        expect(canAct(state)).toBe(false);
        takeSeat(handlers);

        expect(canAct(state)).toBe(true);
        expect(state.reconnectAttempts).toBe(0);
        expect(state.chatMessages.map((entry) => entry.text)).toEqual([t("room.chat.you_joined")]);

        loseConnection();
        vi.advanceTimersByTime(RECONNECT_FIRST_DELAY_MS);
        expect(rejoin).toHaveBeenCalledTimes(2);
    });

    test("shows the lost connection once the reconnects run out", () => {
        const { handlers, rejoin, state } = buildRoom();
        takeSeat(handlers);

        for (let attempt = 0; attempt <= MAX_RECONNECT_ATTEMPTS; attempt += 1) {
            loseConnection();
            vi.runOnlyPendingTimers();
        }

        expect(rejoin).toHaveBeenCalledTimes(MAX_RECONNECT_ATTEMPTS);
        expect(isConnectionLost(state)).toBe(true);
    });

    test.each([
        ["before the first join", () => {}],
        ["once seated", takeSeat],
    ])(
        "reconnects at once on resume %s, dropping the pending delay, and says the user joined once",
        (_when, before) => {
            const { handlers, rejoin, state } = buildRoom();
            before(handlers);

            loseConnection();
            window.dispatchEvent(new Event("online"));
            expect(rejoin).toHaveBeenCalledTimes(1);
            vi.runOnlyPendingTimers();
            takeSeat(handlers);

            expect(rejoin).toHaveBeenCalledTimes(1);
            expect(state.chatMessages.map((entry) => entry.text)).toEqual([
                t("room.chat.you_joined"),
            ]);
        },
    );

    test("leaves the join retry of a starting table and a refused page alone on resume", () => {
        const { handlers, rejoin } = buildRoom();

        handleMessage(handlers, { message: "room_transitioning", type: "error" });
        loseConnection();
        window.dispatchEvent(new Event("online"));
        expect(rejoin).not.toHaveBeenCalled();
        vi.advanceTimersByTime(JOIN_RETRY_DELAY_MS);
        expect(rejoin).toHaveBeenCalledTimes(1);

        handleMessage(handlers, { message: "room_not_found", type: "error" });
        window.dispatchEvent(new Event("online"));
        expect(rejoin).toHaveBeenCalledTimes(1);
    });
});

describe("the last table", () => {
    const host = { is_bot: false, is_owner: true, name: "Alice", ready: true };
    const guest = { is_bot: false, is_owner: false, name: "Bob", ready: true };
    const hardBot = { bot: "hard", is_bot: true, is_owner: false, name: "ai", ready: true };
    const tsumogiriBot = { ...hardBot, bot: "tsumogiri" };
    const hintsOn = STANDARD_TABLE;
    const hintsOff = { ...hintsOn, hints: false, length: "tonpusen" };

    function startTable(
        players: object[],
        finalTable: object,
        answerBeforeStart: Record<string, unknown> | null = null,
        mode: GameMode = FOUR_PLAYER,
    ): void {
        const { handlers, session, state, timers } = buildRoom(mode);
        state.connectionStatus = "connected";
        vi.spyOn(session, "send").mockReturnValue(true);
        const room = { can_start: true, players };
        handleMessage(handlers, {
            ...room,
            is_owner: true,
            player_name: "Alice",
            settings: { table: hintsOn },
            type: "room_joined",
        });
        buildActionCallbacks(state, {
            navigate: vi.fn(),
            render: vi.fn(),
            session,
            timers,
        }).handleStartGame();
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

        startTable([host, hardBot, tsumogiriBot], hintsOff, null, SANMA);

        expect(lastTableStore.load()).toEqual({
            bots: { hard: 1 },
            mode: "sanma",
            table: hintsOff,
            tsumogiri: 1,
        });
    });

    test("is kept when a table with a guest or one a home page tile starts is started, or a start is refused", () => {
        const previous: LastTable = {
            bots: { medium: 3 },
            table: {
                ...STANDARD_TABLE,
                hints: true,
                length: "hanchan",
                live_delay_minutes: 0,
                timer: "60+0",
            },
            tsumogiri: 0,
        };
        lastTableStore.save(previous);

        startTable([host, guest, hardBot, hardBot], hintsOff);
        expect(lastTableStore.load()).toEqual(previous);

        startTable([host, hardBot, hardBot, hardBot], hintsOn);
        startTable([host, hardBot, hardBot], hintsOn, null, SANMA);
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

        buildActionCallbacks(createRoomState(true), {
            navigate,
            render: vi.fn(),
            session: null,
            timers: createRoomTimers(),
        }).handleLeaveRoom();

        expect(navigate).toHaveBeenCalledExactlyOnceWith("/", { replace: true });
    });
});
