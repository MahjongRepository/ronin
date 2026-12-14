import { type ApiResult, isRecord } from "@/api";
import { type ChatEntry } from "@/chat";
import { formatList, t } from "@/i18n";
import { type LobbySocket, type SocketStatus } from "@/lobby-socket";

interface PlayerInfo {
    name: string;
    ready: boolean;
    is_bot: boolean;
    is_owner: boolean;
}

type ConnectionStatus = SocketStatus | "connecting";

const BOT_LEVELS = ["medium", "hard"] as const;

type BotLevel = (typeof BOT_LEVELS)[number];

type BotCounts = Record<BotLevel, number>;

interface PageError {
    code: string;
    seatedRoomId?: string;
}

interface RoomConfig {
    readonly chatMaxLength: number;
    readonly roomName: string;
    readonly wsUrl: string;
}

type RoomConfigAnswer =
    | { readonly kind: "open"; readonly config: RoomConfig }
    | { readonly kind: "gone"; readonly gameUrl: string | null }
    | { readonly kind: "failed" };

const ROOM_NOT_FOUND = "room_not_found";

const ROOM_SEATS = 4;

const PAGE_ERROR = {
    GAME_START_INVALID: "game_start_invalid",
    JOIN_RETRIES_EXHAUSTED: "join_retries_exhausted",
    PAGE_SETUP_FAILED: "page_setup_failed",
} as const;

interface RoomState {
    players: PlayerInfo[];
    chatMessages: ChatEntry[];
    connectionStatus: ConnectionStatus;
    isOwner: boolean;
    canStart: boolean;
    currentPlayerName: string;
    joinRetries: number;
    joinRetryTimer: ReturnType<typeof setTimeout> | null;
    handedOff: boolean;
    pageError: PageError | null;
    reconnectAttempts: number;
    reconnecting: boolean;
    socket: LobbySocket | null;
    botMarks: Map<number, BotLevel>;
    botsAvailable: BotCounts;
    startIntent: BotLevel | null;
}

function createRoomState(startIntent: BotLevel | null = null): RoomState {
    return {
        botMarks: new Map(),
        botsAvailable: { hard: 0, medium: 0 },
        canStart: false,
        chatMessages: [],
        connectionStatus: "connecting",
        currentPlayerName: "",
        handedOff: false,
        isOwner: false,
        joinRetries: 0,
        joinRetryTimer: null,
        pageError: null,
        players: [],
        reconnectAttempts: 0,
        reconnecting: false,
        socket: null,
        startIntent,
    };
}

function resetSeat(state: RoomState): void {
    const { socket } = state;
    Object.assign(state, createRoomState(), { socket });
}

function hasEnded(state: RoomState): boolean {
    return state.pageError !== null || state.handedOff;
}

function isSeated(state: RoomState): boolean {
    return state.currentPlayerName !== "" && !hasEnded(state);
}

function isMe(state: RoomState, player: PlayerInfo): boolean {
    return !player.is_bot && player.name === state.currentPlayerName;
}

function canAct(state: RoomState): boolean {
    return isSeated(state) && state.connectionStatus === "connected" && !state.reconnecting;
}

function isConnectionLost(state: RoomState): boolean {
    const closed = state.connectionStatus === "disconnected" || state.connectionStatus === "error";
    return closed && state.pageError === null && state.joinRetryTimer === null;
}

function getMyReadyState(state: RoomState): boolean {
    return state.players.find((player) => isMe(state, player))?.ready ?? false;
}

function countOpenSeats(state: RoomState): number {
    return state.players.filter((player) => player.is_bot).length;
}

function offersBots(state: RoomState): boolean {
    return state.isOwner && isSeated(state);
}

function isOpenSeat(state: RoomState, seat: number): boolean {
    return state.players[seat]?.is_bot === true;
}

function markBot(state: RoomState, seat: number, level: BotLevel): void {
    if (isOpenSeat(state, seat)) {
        state.botMarks.set(seat, level);
    }
}

function markOpenSeats(state: RoomState, level: BotLevel): void {
    state.players.forEach((_player, seat) => markBot(state, seat, level));
}

function dropClosedSeatMarks(state: RoomState): void {
    for (const seat of state.botMarks.keys()) {
        if (!isOpenSeat(state, seat)) {
            state.botMarks.delete(seat);
        }
    }
}

function countMarkedBots(state: RoomState, level: BotLevel): number {
    return [...state.botMarks.values()].filter((marked) => marked === level).length;
}

function canMarkBot(state: RoomState, level: BotLevel): boolean {
    return state.botsAvailable[level] > countMarkedBots(state, level);
}

function botMarksExceedAvailability(state: RoomState): boolean {
    return BOT_LEVELS.some((level) => countMarkedBots(state, level) > state.botsAvailable[level]);
}

function readBotCounts(data: unknown): BotCounts {
    const counts: BotCounts = { hard: 0, medium: 0 };
    if (!isRecord(data)) {
        return counts;
    }
    for (const level of BOT_LEVELS) {
        const count = data[level];
        if (typeof count === "number" && Number.isInteger(count) && count >= 0) {
            counts[level] = count;
        }
    }
    return counts;
}

function describeStartBlocker(state: RoomState): string | null {
    if (state.canStart) {
        return null;
    }
    const waitingFor = state.players
        .filter((player) => !player.is_bot && !player.is_owner && !player.ready)
        .map((player) => player.name);
    if (waitingFor.length === 0) {
        return null;
    }
    return t("room.waiting_for", { names: formatList(waitingFor) });
}

function parseRoomConfig(data: unknown): RoomConfig | null {
    if (!isRecord(data)) {
        return null;
    }
    const { chat_max_length: chatMaxLength, room_name: roomName, ws_url: wsUrl } = data;
    if (
        typeof roomName !== "string" ||
        roomName === "" ||
        typeof wsUrl !== "string" ||
        wsUrl === "" ||
        typeof chatMaxLength !== "number" ||
        !Number.isInteger(chatMaxLength) ||
        chatMaxLength <= 0
    ) {
        return null;
    }
    return { chatMaxLength, roomName, wsUrl };
}

function readGameUrl(data: unknown): string | null {
    return isRecord(data) && typeof data.game_url === "string" && data.game_url !== ""
        ? data.game_url
        : null;
}

function readRoomConfigAnswer(result: ApiResult): RoomConfigAnswer {
    if (!result.ok) {
        return result.error === ROOM_NOT_FOUND
            ? { gameUrl: readGameUrl(result.data), kind: "gone" }
            : { kind: "failed" };
    }
    const config = parseRoomConfig(result.data);
    return config === null ? { kind: "failed" } : { config, kind: "open" };
}

export {
    BOT_LEVELS,
    PAGE_ERROR,
    ROOM_SEATS,
    botMarksExceedAvailability,
    canAct,
    canMarkBot,
    countMarkedBots,
    countOpenSeats,
    createRoomState,
    describeStartBlocker,
    dropClosedSeatMarks,
    getMyReadyState,
    hasEnded,
    isConnectionLost,
    isMe,
    isSeated,
    markBot,
    markOpenSeats,
    offersBots,
    readBotCounts,
    readRoomConfigAnswer,
    resetSeat,
};
export type {
    BotCounts,
    BotLevel,
    ConnectionStatus,
    PageError,
    PlayerInfo,
    RoomConfig,
    RoomConfigAnswer,
    RoomState,
};
