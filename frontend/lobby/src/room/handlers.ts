import { type NavigateOptions } from "@ronin/shared/router";

import { apiGet } from "@/api";
import { type ChatLine } from "@/chat";
import { type MessageKey, formatTime, reportI18nError, t } from "@/i18n";
import { dismissLobbyDialogs } from "@/lobby-dialog";
import { type SocketStatus, readString } from "@/lobby-socket";
import { afterGameStartSound, playChatSound } from "@/lobby-sounds";
import { OCCUPANCY, type OccupancyText, describeOccupancyError } from "@/occupancy-errors";
import { fillOtherSeats, isStartedByBotTile, lastTableStore } from "@/room/last-table";
import {
    BOT_LEVELS,
    PAGE_ERROR,
    type PlayerInfo,
    type RoomConfigAnswer,
    type RoomSnapshot,
    type RoomState,
    type RoomTab,
    type SeatPick,
    type ShareOutcome,
    TSUMOGIRI,
    canAct,
    canChangeBot,
    canEditSeats,
    canSendStart,
    countPicks,
    dropConfirmedBots,
    dropGoneKickCandidate,
    getMyReadyState,
    hasEnded,
    isChatShown,
    isMe,
    isSeated,
    offersKick,
    parseRoomSnapshot,
    readBotCounts,
    readRoomConfigAnswer,
    resetSeat,
    showTab,
    trackClearedReady,
} from "@/room/state";
import {
    type TableSettings,
    isSameTable,
    savedTableStore,
    withoutStandard,
} from "@/room/table-settings";
import { GAME_REOPEN_OFFER_MS, enterGame, gamePageUrl, readGameStart } from "@/session";

type RenderRoom = () => void;

type Navigate = (url: string, options?: NavigateOptions) => void;

interface ActionCallbacks {
    handleAskKick: (name: string) => void;
    handleCancelKick: () => void;
    handleChangeSettings: (change: Partial<TableSettings>) => void;
    handleKickPlayer: (name: string) => void;
    handleLeaveRoom: () => void;
    handlePickSeat: (seat: number, pick: SeatPick) => void;
    handleReopenGame: () => void;
    handleSaveTable: () => void;
    handleSelectTab: (tab: RoomTab) => void;
    handleSendChat: (text: string) => boolean;
    handleShareRoom: (text: string) => void;
    handleStartGame: () => void;
    handleToggleReady: () => void;
    handleUnpickSeat: (seat: number) => void;
}

type MessageHandlerMap = Record<string, (msg: Record<string, unknown>) => void>;

const JOIN_RETRY_DELAY_MS = 2000;
const MAX_JOIN_RETRIES = 30;
const RECONNECT_FIRST_DELAY_MS = 1000;
const RECONNECT_MAX_DELAY_MS = 15_000;
const MAX_RECONNECT_ATTEMPTS = 24;
const RESUME_RECONNECT_AFTER_HIDDEN_MS = 20_000;
const SHARE_OUTCOME_MS = 2000;
const TABLE_SAVED_MS = 2000;
const LOBBY_PATH = "/";
const ROOM_EXPIRED = "room_expired";
const KICKED_FROM_ROOM = "kicked_from_room";
const ROOM_TRANSITIONING = "room_transitioning";
const RETRYABLE_JOIN_ERRORS: ReadonlySet<unknown> = new Set([
    OCCUPANCY.MATCH_STARTING,
    ROOM_TRANSITIONING,
]);
const OTHER_THAN_START_ERRORS: ReadonlySet<unknown> = new Set([
    "invalid_kick_target",
    "owner_cannot_ready",
]);
const START_FAILURES_SENT_TO_EVERYONE: ReadonlySet<unknown> = new Set([
    "bots_unavailable",
    "game_server_error",
    "game_server_full",
    "game_server_unavailable",
    "internal_error",
    "player_in_game",
    "seats_changed",
]);
const SEAT_ENDING_ERRORS: ReadonlySet<unknown> = new Set([
    KICKED_FROM_ROOM,
    OCCUPANCY.REPLACED_BY_NEW_CONNECTION,
    ROOM_EXPIRED,
]);

const ROOM_OCCUPANCY_TEXT: OccupancyText = {
    [OCCUPANCY.ALREADY_IN_ROOM]: "room.occupancy.already_in_room",
    [OCCUPANCY.REPLACED_BY_NEW_CONNECTION]: "room.occupancy.replaced_by_new_connection",
};

const ROOM_ERROR_CODES = [
    "bots_unavailable",
    "game_server_error",
    "game_server_full",
    "game_server_unavailable",
    "internal_error",
    "invalid_kick_target",
    KICKED_FROM_ROOM,
    "maintenance_mode",
    "not_all_ready",
    "not_in_room",
    "not_owner",
    "owner_cannot_ready",
    "player_in_game",
    "rate_limited",
    ROOM_EXPIRED,
    "room_full",
    "room_not_found",
    "seats_changed",
    PAGE_ERROR.GAME_START_INVALID,
    PAGE_ERROR.JOIN_RETRIES_EXHAUSTED,
    PAGE_ERROR.PAGE_SETUP_FAILED,
    ROOM_TRANSITIONING,
] as const;

type RoomErrorCode = (typeof ROOM_ERROR_CODES)[number];

function isRoomErrorCode(code: unknown): code is RoomErrorCode {
    return ROOM_ERROR_CODES.some((known) => known === code);
}

function roomErrorKey(code: RoomErrorCode): MessageKey {
    return `room.error.${code}`;
}

function describeRoomError(code: unknown): string {
    if (isRoomErrorCode(code)) {
        return t(roomErrorKey(code));
    }
    const occupancyText = describeOccupancyError(code, ROOM_OCCUPANCY_TEXT);
    if (occupancyText !== null) {
        return occupancyText;
    }
    reportI18nError(`room.error.${String(code)}`, "unknown room error code");
    return t("room.error.unknown");
}

function reportInvalidMessage(message: Record<string, unknown>): void {
    console.error("room message invalid", message);
}

function applySnapshot(state: RoomState, snapshot: RoomSnapshot, render: RenderRoom): void {
    const before = { ready: getMyReadyState(state), table: state.table };
    state.players = snapshot.players;
    state.canStart = snapshot.canStart;
    state.botsAvailable = snapshot.botsAvailable;
    // Derive isOwner from the authoritative player list as a fallback,
    // so ownership is corrected even if the owner_changed message was missed.
    const self = state.players.find((player) => isMe(state, player));
    if (self) {
        state.isOwner = self.is_owner;
    }
    state.table = snapshot.table ?? state.table;
    trackClearedReady(state, before);
    dropConfirmedBots(state);
    dropGoneKickCandidate(state);
    render();
}

function readSeatedRoomId(message: Record<string, unknown>): string | undefined {
    if (message.message !== OCCUPANCY.ALREADY_IN_ROOM) {
        return undefined;
    }
    return readString(message, "room_id") ?? undefined;
}

function cancelJoinRetry(state: RoomState): void {
    if (state.joinRetryTimer !== null) {
        clearTimeout(state.joinRetryTimer);
        state.joinRetryTimer = null;
    }
}

function joinRoom(state: RoomState, render: RenderRoom, wsUrl: string): void {
    state.connectionStatus = "connecting";
    render();
    state.socket?.connect(wsUrl);
}

function scheduleReconnect(state: RoomState, render: RenderRoom, rejoin: () => void): void {
    if (state.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
        state.connectionStatus = "disconnected";
        render();
        return;
    }
    const delay = Math.min(
        RECONNECT_FIRST_DELAY_MS * 2 ** state.reconnectAttempts,
        RECONNECT_MAX_DELAY_MS,
    );
    state.reconnectAttempts += 1;
    state.reconnecting = true;
    state.connectionStatus = "connecting";
    state.joinRetryTimer = setTimeout(() => {
        state.joinRetryTimer = null;
        rejoin();
    }, delay);
    render();
}

function buildStatusHandler(
    state: RoomState,
    render: RenderRoom,
    rejoin: () => void,
): (status: SocketStatus) => void {
    return (status) => {
        if (status !== "connected") {
            state.startPending = false;
            state.unconfirmedBots.clear();
        }
        if (status !== "connected" && isSeated(state) && state.joinRetryTimer === null) {
            scheduleReconnect(state, render, rejoin);
            return;
        }
        state.connectionStatus = status;
        render();
    };
}

function reconnectOnResume(state: RoomState, rejoin: () => void): void {
    if (!isSeated(state)) {
        return;
    }
    cancelJoinRetry(state);
    state.reconnectAttempts = 0;
    state.reconnecting = true;
    rejoin();
}

function sendStartGame(state: RoomState, render: RenderRoom): void {
    if (!state.socket || state.startPending || !canAct(state) || !canSendStart(state)) {
        return;
    }
    state.startFailure = null;
    state.startPending = state.socket.send({ type: "start_game" });
    render();
}

function rememberTable(state: RoomState): void {
    if (!state.startPending || state.table === null) {
        return;
    }
    const bots = Object.fromEntries(
        BOT_LEVELS.map((level) => [level, countPicks(state, level)]).filter(
            ([, count]) => count !== 0,
        ),
    );
    const last = { bots, table: state.table, tsumogiri: countPicks(state, TSUMOGIRI) };
    if (fillOtherSeats(last) && !isStartedByBotTile(last)) {
        lastTableStore.save(last);
    }
}

function buildMessageHandlers(
    state: RoomState,
    render: RenderRoom,
    rejoin: () => void,
): MessageHandlerMap {
    function appendChat(line: ChatLine): void {
        state.chatMessages.push({ ...line, timestamp: formatTime(new Date()) });
        render();
    }

    function appendError(code: unknown): void {
        state.chatUnread = !isChatShown(state);
        appendChat({ kind: "system", text: describeRoomError(code) });
    }

    function endPage(code: string, seatedRoomId?: string): void {
        cancelJoinRetry(state);
        state.pageError = { code, seatedRoomId };
        render();
    }

    function onRoomJoined(message: Record<string, unknown>): void {
        const snapshot = parseRoomSnapshot(message);
        const playerName = readString(message, "player_name");
        const isOwner = message.is_owner;
        if (snapshot === null || playerName === null || typeof isOwner !== "boolean") {
            reportInvalidMessage(message);
            return;
        }
        const reconnected = state.reconnecting;
        state.reconnecting = false;
        state.reconnectAttempts = 0;
        state.preview = null;
        state.startPending = false;
        state.unconfirmedBots.clear();
        state.startFailure = null;
        state.currentPlayerName = playerName;
        state.isOwner = isOwner;
        applySnapshot(state, snapshot, render);
        if (!reconnected) {
            appendChat({ kind: "system", text: t("room.chat.you_joined") });
        }
    }

    function announcePlayerChange(
        key: "room.chat.player_joined" | "room.chat.player_kicked" | "room.chat.player_left",
    ): (message: Record<string, unknown>) => void {
        return (message) => {
            const snapshot = parseRoomSnapshot(message);
            const name = readString(message, "player_name");
            if (snapshot === null || name === null) {
                reportInvalidMessage(message);
                return;
            }
            state.startFailure = null;
            applySnapshot(state, snapshot, render);
            appendChat({ kind: "system", text: t(key, { name }) });
        };
    }

    function onOwnerChanged(message: Record<string, unknown>): void {
        const snapshot = parseRoomSnapshot(message);
        const isOwner = message.is_owner;
        if (snapshot === null || typeof isOwner !== "boolean") {
            reportInvalidMessage(message);
            return;
        }
        state.isOwner = isOwner;
        applySnapshot(state, snapshot, render);
        appendChat({ kind: "system", text: t("room.chat.now_host") });
    }

    function onTableChanged(message: Record<string, unknown>): void {
        const snapshot = parseRoomSnapshot(message);
        if (snapshot === null) {
            reportInvalidMessage(message);
            return;
        }
        state.startFailure = null;
        applySnapshot(state, snapshot, render);
    }

    function onReadyChanged(message: Record<string, unknown>): void {
        const snapshot = parseRoomSnapshot(message);
        if (snapshot === null) {
            reportInvalidMessage(message);
            return;
        }
        applySnapshot(state, snapshot, render);
    }

    function onChat(message: Record<string, unknown>): void {
        const sender = readString(message, "player_name");
        const text = readString(message, "text");
        if (sender === null || text === null) {
            reportInvalidMessage(message);
            return;
        }
        state.chatUnread = !isChatShown(state);
        appendChat({ kind: "player", sender, text });
        playChatSound();
    }

    function scheduleRejoin(code: unknown): void {
        if (state.joinRetries >= MAX_JOIN_RETRIES) {
            endPage(PAGE_ERROR.JOIN_RETRIES_EXHAUSTED);
            return;
        }
        if (state.joinRetries === 0) {
            appendError(code);
        }
        state.joinRetries += 1;
        cancelJoinRetry(state);
        state.joinRetryTimer = setTimeout(() => {
            state.joinRetryTimer = null;
            rejoin();
        }, JOIN_RETRY_DELAY_MS);
    }

    function isStartFailure(code: unknown): boolean {
        return state.isOwner
            ? state.startPending && !OTHER_THAN_START_ERRORS.has(code)
            : START_FAILURES_SENT_TO_EVERYONE.has(code);
    }

    function onError(message: Record<string, unknown>): void {
        const code = message.message;
        state.unconfirmedBots.clear();
        if (isStartFailure(code)) {
            state.startPending = false;
            state.startFailure = String(code);
        }
        const joined = state.currentPlayerName !== "" && !state.reconnecting;
        if (!joined && RETRYABLE_JOIN_ERRORS.has(code)) {
            scheduleRejoin(code);
            return;
        }
        if (!joined || SEAT_ENDING_ERRORS.has(code)) {
            endPage(String(code), readSeatedRoomId(message));
            return;
        }
        appendError(code);
    }

    function offerGameReopen(url: string): void {
        state.gameReopen = { offered: false, url };
        state.gameReopenTimer = setTimeout(() => {
            state.gameReopenTimer = null;
            state.gameReopen = { offered: true, url };
            render();
        }, GAME_REOPEN_OFFER_MS);
    }

    function onGameStarting(message: Record<string, unknown>): void {
        state.socket?.disconnect();
        const start = readGameStart(message);
        if (!start) {
            endPage(PAGE_ERROR.GAME_START_INVALID);
            return;
        }
        rememberTable(state);
        cancelJoinRetry(state);
        state.handedOff = true;
        dismissLobbyDialogs();
        offerGameReopen(gamePageUrl(start));
        render();
        afterGameStartSound(() => enterGame(start));
    }

    return {
        bots_available: (msg) => {
            state.botsAvailable = readBotCounts(msg.bots_available);
            render();
        },
        bots_changed: onTableChanged,
        chat: onChat,
        error: onError,
        game_starting: onGameStarting,
        owner_changed: onOwnerChanged,
        player_joined: announcePlayerChange("room.chat.player_joined"),
        player_kicked: announcePlayerChange("room.chat.player_kicked"),
        player_left: announcePlayerChange("room.chat.player_left"),
        player_ready_changed: onReadyChanged,
        room_joined: onRoomJoined,
        settings_changed: onTableChanged,
    };
}

function handleMessage(handlers: MessageHandlerMap, message: Record<string, unknown>): void {
    if (typeof message.type === "string") {
        handlers[message.type]?.(message);
    }
}

function leaveOnPageExit(state: RoomState): void {
    cancelJoinRetry(state);
    state.socket?.disconnect();
}

function rejoinOnPageShow(state: RoomState, rejoin: () => void): void {
    if (hasEnded(state)) {
        return;
    }
    cancelJoinRetry(state);
    resetSeat(state);
    rejoin();
}

function cancelGameReopen(state: RoomState): void {
    state.gameReopen = null;
    if (state.gameReopenTimer !== null) {
        clearTimeout(state.gameReopenTimer);
        state.gameReopenTimer = null;
    }
}

function cancelShare(state: RoomState): void {
    state.shareAttempt += 1;
    if (state.shareOutcomeTimer !== null) {
        clearTimeout(state.shareOutcomeTimer);
        state.shareOutcomeTimer = null;
    }
}

async function copyToClipboard(text: string): Promise<ShareOutcome> {
    try {
        await navigator.clipboard.writeText(text);
        return "copied";
    } catch {
        return "failed";
    }
}

async function shareRoom(state: RoomState, render: RenderRoom, text: string): Promise<void> {
    cancelShare(state);
    const attempt = state.shareAttempt;
    const outcome = await copyToClipboard(text);
    if (attempt !== state.shareAttempt) {
        return;
    }
    state.shareOutcome = outcome;
    state.shareOutcomeTimer = setTimeout(() => {
        state.shareOutcomeTimer = null;
        state.shareOutcome = null;
        render();
    }, SHARE_OUTCOME_MS);
    render();
}

function cancelTableSaved(state: RoomState): void {
    if (state.tableSavedTimer !== null) {
        clearTimeout(state.tableSavedTimer);
        state.tableSavedTimer = null;
    }
}

function saveTable(state: RoomState, render: RenderRoom): void {
    if (state.table === null) {
        return;
    }
    cancelTableSaved(state);
    state.savedTable = withoutStandard(state.table);
    savedTableStore.save(state.savedTable);
    state.tableSavedTimer = setTimeout(() => {
        state.tableSavedTimer = null;
        render();
    }, TABLE_SAVED_MS);
    render();
}

async function fetchRoomConfig(roomId: string): Promise<RoomConfigAnswer> {
    const result = await apiGet(`/api/lobby/rooms/${encodeURIComponent(roomId)}`);
    const answer = readRoomConfigAnswer(result);
    if (answer.kind === "failed") {
        console.error("room config not loaded", result.ok ? "invalid answer" : result.error);
    }
    return answer;
}

function buildActionCallbacks(
    state: RoomState,
    render: RenderRoom,
    navigate: Navigate,
): ActionCallbacks {
    function findKickable(name: string): PlayerInfo | undefined {
        return state.players.find((player) => player.name === name && offersKick(state, player));
    }

    function changeSeatBot(seat: number, bot: SeatPick | null): void {
        if (!state.socket || !canChangeBot(state, seat)) {
            return;
        }
        const request =
            bot === null ? { seat, type: "remove_bot" } : { bot, seat, type: "pick_bot" };
        if (state.socket.send(request)) {
            state.unconfirmedBots.set(seat, bot);
        }
        state.startFailure = null;
        render();
    }

    return {
        handleAskKick(name) {
            if (findKickable(name) !== undefined) {
                state.kickCandidate = name;
                render();
            }
        },
        handleCancelKick() {
            state.kickCandidate = null;
            render();
        },
        handleChangeSettings(change) {
            const { socket, table } = state;
            if (
                !socket ||
                !state.isOwner ||
                !canEditSeats(state) ||
                table === null ||
                isSameTable(table, { ...table, ...change })
            ) {
                return;
            }
            socket.send({ table: change, type: "change_settings" });
        },
        handleKickPlayer(name) {
            if (!state.socket || !canEditSeats(state) || findKickable(name) === undefined) {
                return;
            }
            state.kickCandidate = null;
            state.socket.send({ player_name: name, type: "kick_player" });
            render();
        },
        handleLeaveRoom() {
            state.socket?.send({ type: "leave_room" });
            state.socket?.disconnect();
            navigate(LOBBY_PATH, { replace: true });
        },
        handlePickSeat(seat, pick) {
            changeSeatBot(seat, pick);
        },
        handleReopenGame() {
            if (state.gameReopen?.offered === true) {
                window.location.replace(state.gameReopen.url);
            }
        },
        handleSaveTable() {
            saveTable(state, render);
        },
        handleSelectTab(tab) {
            showTab(state, tab);
            render();
        },
        handleSendChat(text) {
            const trimmed = text.trim();
            if (!trimmed || !state.socket || !canAct(state)) {
                return false;
            }
            return state.socket.send({ text: trimmed, type: "chat" });
        },
        handleShareRoom(text) {
            void shareRoom(state, render, text);
        },
        handleStartGame() {
            sendStartGame(state, render);
        },
        handleToggleReady() {
            if (!state.socket || !canAct(state)) {
                return;
            }
            const ready = !getMyReadyState(state);
            if (state.socket.send({ ready, type: "set_ready" }) && ready) {
                state.startFailure = null;
                render();
            }
        },
        handleUnpickSeat(seat) {
            changeSeatBot(seat, null);
        },
    };
}

export {
    JOIN_RETRY_DELAY_MS,
    MAX_JOIN_RETRIES,
    MAX_RECONNECT_ATTEMPTS,
    RESUME_RECONNECT_AFTER_HIDDEN_MS,
    ROOM_ERROR_CODES,
    SHARE_OUTCOME_MS,
    buildActionCallbacks,
    buildMessageHandlers,
    buildStatusHandler,
    cancelGameReopen,
    cancelShare,
    cancelTableSaved,
    describeRoomError,
    fetchRoomConfig,
    handleMessage,
    joinRoom,
    leaveOnPageExit,
    reconnectOnResume,
    rejoinOnPageShow,
};
export type { ActionCallbacks, MessageHandlerMap, Navigate, RenderRoom };
