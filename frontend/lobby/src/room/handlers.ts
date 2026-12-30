import { reportBrowserError } from "@ronin/shared/browser-errors";
import { type NavigateOptions } from "@ronin/shared/router";

import { apiGet, readString } from "@/api";
import { askQuestion } from "@/app/question";
import { type ChatLine } from "@/chat";
import { BOT_LEVELS, type BotLevel } from "@/game-modes";
import { t } from "@/i18n";
import { dismissLobbyDialogs } from "@/lobby-dialog";
import { afterGameStartSound, playChatSound } from "@/lobby-sounds";
import { type MessageHandlers } from "@/message-handlers";
import { OCCUPANCY } from "@/occupancy-errors";
import {
    KICKED_FROM_ROOM,
    ROOM_EXPIRED,
    ROOM_TRANSITIONING,
    describeRoomError,
} from "@/room/errors";
import { fillOtherSeats, isStartedByBotTile, lastTableStore } from "@/room/last-table";
import {
    PAGE_ERROR,
    type PlayerInfo,
    type RoomConfigAnswer,
    type RoomSnapshot,
    type RoomState,
    type RoomTab,
    type ShareOutcome,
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
    offersTestPlay,
    parseRoomSnapshot,
    readBotCounts,
    readRoomConfigAnswer,
    resetSeat,
    showTab,
    trackClearedReady,
} from "@/room/state";
import {
    GAME_REOPEN_OFFER_MS,
    enterGame,
    gamePageUrl,
    preloadGameOnce,
    readGameStart,
} from "@/session";
import { type SessionStatus, type SocketSession } from "@/socket-session";
import {
    type TableSettings,
    isSameTable,
    savedTableStore,
    withoutStandard,
} from "@/table-settings";

type RenderRoom = () => void;

type Navigate = (url: string, options?: NavigateOptions) => void;

interface ActionCallbacks {
    handleAskKick: (name: string) => void;
    handleCancelKick: () => void;
    handleChangeSettings: (change: Partial<TableSettings>) => void;
    handleKickPlayer: (name: string) => void;
    handleLeaveRoom: () => void;
    handlePickSeat: (seat: number, pick: BotLevel) => void;
    handleReopenGame: () => void;
    handleSaveTable: () => void;
    handleSelectTab: (tab: RoomTab) => void;
    handleSendChat: (text: string) => boolean;
    handleShareRoom: (text: string) => void;
    handleStartGame: () => void;
    handleTestPlay: () => void;
    handleToggleReady: () => void;
    handleUnpickSeat: (seat: number) => void;
}

type Timer = ReturnType<typeof setTimeout>;

interface RoomTimers {
    gameReopen: Timer | null;
    shareOutcome: Timer | null;
    tableSaved: Timer | null;
}

interface ActionContext {
    readonly navigate: Navigate;
    readonly render: RenderRoom;
    readonly session: SocketSession | null;
    readonly timers: RoomTimers;
}

type RoomMessageType =
    | "bots_available"
    | "bots_changed"
    | "chat"
    | "error"
    | "game_starting"
    | "owner_changed"
    | "player_joined"
    | "player_kicked"
    | "player_left"
    | "player_ready_changed"
    | "room_joined"
    | "settings_changed";

const JOIN_RETRY_DELAY_MS = 2000;
const MAX_JOIN_RETRIES = 30;
const SHARE_OUTCOME_MS = 2000;
const TABLE_SAVED_MS = 2000;
const LOBBY_PATH = "/";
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

function createRoomTimers(): RoomTimers {
    return { gameReopen: null, shareOutcome: null, tableSaved: null };
}

function cancelTimer(timers: RoomTimers, name: keyof RoomTimers): void {
    const timer = timers[name];
    if (timer !== null) {
        clearTimeout(timer);
        timers[name] = null;
    }
}

function reportInvalidMessage(message: Record<string, unknown>): void {
    console.error("room message invalid", message);
    reportBrowserError("room_message_invalid", message.type);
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

function buildStatusHandler(
    state: RoomState,
    render: RenderRoom,
): (status: SessionStatus, attempts: number) => void {
    return (status, attempts) => {
        if (status === "retrying" || status === "disconnected") {
            state.startPending = null;
            state.unconfirmedBots.clear();
        }
        if (status === "retrying" || status === "connecting") {
            state.reconnecting = isSeated(state);
        }
        state.reconnectAttempts = attempts;
        state.connectionStatus = status === "retrying" ? "connecting" : status;
        render();
    };
}

function sendStartGame(state: RoomState, render: RenderRoom, session: SocketSession | null): void {
    if (session === null || !canEditSeats(state) || !canSendStart(state)) {
        return;
    }
    state.startFailure = null;
    state.startPending = session.send({ type: "start_game" }) ? "start_game" : null;
    render();
}

function askTestPlay(state: RoomState, render: RenderRoom, session: SocketSession | null): void {
    if (session === null || !canEditSeats(state) || !offersTestPlay(state)) {
        return;
    }
    askQuestion({
        confirm: t("room.test_play_question.start"),
        detail: t("room.test_play_question.detail"),
        harmless: true,
        onConfirm: () => {
            if (!canEditSeats(state) || !offersTestPlay(state)) {
                return;
            }
            state.startFailure = null;
            state.startPending = session.send({ type: "start_test_play" })
                ? "start_test_play"
                : null;
            render();
        },
        refuse: t("room.test_play_question.cancel"),
        title: t("room.test_play_question.title"),
    });
}

function rememberTable(state: RoomState): void {
    if (state.startPending !== "start_game" || state.table === null || state.mode === null) {
        return;
    }
    const bots = Object.fromEntries(
        BOT_LEVELS.map((level) => [level, countPicks(state, level)]).filter(
            ([, count]) => count !== 0,
        ),
    );
    const last = {
        bots,
        mode: state.mode.roomMode,
        table: state.table,
    };
    if (fillOtherSeats(last) && !isStartedByBotTile(last)) {
        lastTableStore.save(last);
    }
}

function buildMessageHandlers(
    state: RoomState,
    render: RenderRoom,
    session: SocketSession,
    timers: RoomTimers,
): MessageHandlers<RoomMessageType> {
    function appendChat(line: ChatLine): void {
        state.chatMessages.push({ ...line, sentAt: new Date() });
        render();
    }

    function appendError(code: unknown): void {
        state.chatUnread = !isChatShown(state);
        appendChat({ kind: "system", text: describeRoomError(code) });
    }

    function endPage(code: string, seatedRoomId?: string): void {
        session.cancelRetry();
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
        session.confirmJoin();
        state.reconnectAttempts = 0;
        state.joinRetries = 0;
        state.preview = null;
        state.startPending = null;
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
        session.retryJoinAfter(JOIN_RETRY_DELAY_MS);
    }

    function isStartFailure(code: unknown): boolean {
        return state.isOwner
            ? state.startPending !== null && !OTHER_THAN_START_ERRORS.has(code)
            : START_FAILURES_SENT_TO_EVERYONE.has(code);
    }

    function onError(message: Record<string, unknown>): void {
        const code = message.message;
        if (isStartFailure(code)) {
            state.startPending = null;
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
        if (state.unconfirmedBots.size > 0) {
            session.rejoin();
        }
    }

    function offerGameReopen(url: string): void {
        state.gameReopen = { offered: false, url };
        timers.gameReopen = setTimeout(() => {
            timers.gameReopen = null;
            state.gameReopen = { offered: true, url };
            render();
        }, GAME_REOPEN_OFFER_MS);
    }

    function onGameStarting(message: Record<string, unknown>): void {
        session.release();
        const start = readGameStart(message);
        if (!start) {
            endPage(PAGE_ERROR.GAME_START_INVALID);
            return;
        }
        rememberTable(state);
        state.handedOff = true;
        dismissLobbyDialogs();
        offerGameReopen(gamePageUrl(start));
        render();
        afterGameStartSound(() => enterGame(start));
    }

    return {
        bots_available: (msg) => {
            state.botsAvailable = readBotCounts(msg, "bots_available");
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
        room_joined: (message) => {
            onRoomJoined(message);
            preloadGameOnce();
        },
        settings_changed: onTableChanged,
    };
}

function rejoinOnPageShow(state: RoomState, rejoin: () => void): void {
    if (hasEnded(state)) {
        return;
    }
    resetSeat(state);
    rejoin();
}

function cancelGameReopen(state: RoomState, timers: RoomTimers): void {
    state.gameReopen = null;
    cancelTimer(timers, "gameReopen");
}

function cancelShare(state: RoomState, timers: RoomTimers): void {
    state.shareAttempt += 1;
    cancelTimer(timers, "shareOutcome");
}

async function copyToClipboard(text: string): Promise<ShareOutcome> {
    try {
        await navigator.clipboard.writeText(text);
        return "copied";
    } catch (error) {
        console.error("room invite not copied", error);
        return "failed";
    }
}

async function shareRoom(
    state: RoomState,
    { render, timers }: ActionContext,
    text: string,
): Promise<void> {
    cancelShare(state, timers);
    const attempt = state.shareAttempt;
    const outcome = await copyToClipboard(text);
    if (attempt !== state.shareAttempt) {
        return;
    }
    state.shareOutcome = outcome;
    timers.shareOutcome = setTimeout(() => {
        timers.shareOutcome = null;
        state.shareOutcome = null;
        render();
    }, SHARE_OUTCOME_MS);
    render();
}

function cancelTableSaved(state: RoomState, timers: RoomTimers): void {
    state.tableJustSaved = false;
    cancelTimer(timers, "tableSaved");
}

function saveTable(state: RoomState, { render, timers }: ActionContext): void {
    if (state.table === null) {
        return;
    }
    cancelTableSaved(state, timers);
    const table = withoutStandard(state.table);
    state.tableSaveFailed = !savedTableStore.save(table);
    if (state.tableSaveFailed) {
        render();
        return;
    }
    state.savedTable = table;
    state.tableJustSaved = true;
    timers.tableSaved = setTimeout(() => {
        timers.tableSaved = null;
        state.tableJustSaved = false;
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

function buildActionCallbacks(state: RoomState, context: ActionContext): ActionCallbacks {
    const { navigate, render, session } = context;

    function findKickable(name: string): PlayerInfo | undefined {
        return state.players.find((player) => player.name === name && offersKick(state, player));
    }

    function changeSeatBot(seat: number, bot: BotLevel | null): void {
        if (session === null || !canChangeBot(state, seat)) {
            return;
        }
        const request =
            bot === null ? { seat, type: "remove_bot" } : { bot, seat, type: "pick_bot" };
        if (session.send(request)) {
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
            const { table } = state;
            if (
                session === null ||
                !state.isOwner ||
                !canEditSeats(state) ||
                table === null ||
                isSameTable(table, { ...table, ...change })
            ) {
                return;
            }
            state.tableSaveFailed = false;
            session.send({ table: change, type: "change_settings" });
        },
        handleKickPlayer(name) {
            if (session === null || !canEditSeats(state) || findKickable(name) === undefined) {
                return;
            }
            state.kickCandidate = null;
            session.send({ player_name: name, type: "kick_player" });
            render();
        },
        handleLeaveRoom() {
            session?.send({ type: "leave_room" });
            session?.release();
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
            saveTable(state, context);
        },
        handleSelectTab(tab) {
            showTab(state, tab);
            render();
        },
        handleSendChat(text) {
            const trimmed = text.trim();
            if (!trimmed || session === null || !canAct(state)) {
                return false;
            }
            return session.send({ text: trimmed, type: "chat" });
        },
        handleShareRoom(text) {
            void shareRoom(state, context, text);
        },
        handleStartGame() {
            sendStartGame(state, render, session);
        },
        handleTestPlay() {
            askTestPlay(state, render, session);
        },
        handleToggleReady() {
            if (session === null || !canAct(state)) {
                return;
            }
            const ready = !getMyReadyState(state);
            if (session.send({ ready, type: "set_ready" }) && ready) {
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
    SHARE_OUTCOME_MS,
    buildActionCallbacks,
    buildMessageHandlers,
    buildStatusHandler,
    cancelGameReopen,
    cancelShare,
    cancelTableSaved,
    createRoomTimers,
    fetchRoomConfig,
    rejoinOnPageShow,
};
export type { ActionCallbacks, Navigate, RenderRoom, RoomTimers };
