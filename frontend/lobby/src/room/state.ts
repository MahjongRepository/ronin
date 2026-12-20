import { type ApiResult, isRecord } from "@/api";
import { type ChatEntry } from "@/chat";
import { type MessageKey, formatList, t } from "@/i18n";
import { type LobbySocket, type SocketStatus, readString } from "@/lobby-socket";
import {
    type TableSettings,
    isSameTable,
    readTableSettings,
    savedTableStore,
} from "@/room/table-settings";

interface PlayerInfo {
    name: string;
    ready: boolean;
    is_bot: boolean;
    bot?: SeatPick;
    is_owner: boolean;
}

type ConnectionStatus = SocketStatus | "connecting";

const BOT_LEVELS = ["medium", "hard"] as const;

type BotLevel = (typeof BOT_LEVELS)[number];

type BotCounts = Record<BotLevel, number>;

const TSUMOGIRI = "tsumogiri";

const SEAT_PICKS = [...BOT_LEVELS, TSUMOGIRI] as const;

type SeatPick = (typeof SEAT_PICKS)[number];

interface BotPicks {
    readonly bots: Readonly<Partial<BotCounts>>;
    readonly tsumogiri: number;
}

type ShareOutcome = "copied" | "failed";

interface PageError {
    code: string;
    seatedRoomId?: string;
}

interface RoomConfig {
    readonly chatMaxLength: number;
    readonly roomName: string;
    readonly table: TableSettings;
    readonly wsUrl: string;
}

interface RoomSnapshot {
    readonly botsAvailable: BotCounts;
    readonly canStart: boolean;
    readonly players: PlayerInfo[];
    readonly table: TableSettings | null;
}

interface GameReopen {
    readonly offered: boolean;
    readonly url: string;
}

interface RoomPreview {
    readonly playerName: string;
}

type RoomTab = "players" | "chat" | "settings";

type RoomConfigAnswer =
    | { readonly kind: "open"; readonly config: RoomConfig }
    | { readonly kind: "gone"; readonly gameUrl: string | null }
    | { readonly kind: "failed" };

const ROOM_NOT_FOUND = "room_not_found";

const ROOM_SEATS = 4;

const WIDE_ROOM = "(width > 768px)";

const PAGE_ERROR = {
    GAME_START_INVALID: "game_start_invalid",
    JOIN_RETRIES_EXHAUSTED: "join_retries_exhausted",
    PAGE_SETUP_FAILED: "page_setup_failed",
} as const;

interface RoomState {
    players: PlayerInfo[];
    chatMessages: ChatEntry[];
    chatUnread: boolean;
    connectionStatus: ConnectionStatus;
    isOwner: boolean;
    canStart: boolean;
    currentPlayerName: string;
    preview: RoomPreview | null;
    joinRetries: number;
    joinRetryTimer: ReturnType<typeof setTimeout> | null;
    gameReopen: GameReopen | null;
    gameReopenTimer: ReturnType<typeof setTimeout> | null;
    handedOff: boolean;
    kickCandidate: string | null;
    pageError: PageError | null;
    unconfirmedBots: Map<number, SeatPick | null>;
    reconnectAttempts: number;
    readyCleared: boolean;
    reconnecting: boolean;
    socket: LobbySocket | null;
    botsAvailable: BotCounts;
    startFailure: string | null;
    startPending: boolean;
    tab: RoomTab;
    table: TableSettings | null;
    savedTable: TableSettings | null;
    tableSavedTimer: ReturnType<typeof setTimeout> | null;
    shareAttempt: number;
    shareOutcome: ShareOutcome | null;
    shareOutcomeTimer: ReturnType<typeof setTimeout> | null;
    wide: boolean;
}

function createRoomState(
    preview: RoomPreview | null = null,
    table: TableSettings | null = null,
): RoomState {
    return {
        botsAvailable: { hard: 0, medium: 0 },
        canStart: false,
        chatMessages: [],
        chatUnread: false,
        connectionStatus: "connecting",
        currentPlayerName: "",
        gameReopen: null,
        gameReopenTimer: null,
        handedOff: false,
        isOwner: false,
        joinRetries: 0,
        joinRetryTimer: null,
        kickCandidate: null,
        pageError: null,
        players: [],
        preview,
        readyCleared: false,
        reconnectAttempts: 0,
        reconnecting: false,
        savedTable: savedTableStore.load(),
        shareAttempt: 0,
        shareOutcome: null,
        shareOutcomeTimer: null,
        socket: null,
        startFailure: null,
        startPending: false,
        tab: "players",
        table,
        tableSavedTimer: null,
        unconfirmedBots: new Map(),
        wide: window.matchMedia(WIDE_ROOM).matches,
    };
}

function resetSeat(state: RoomState): void {
    const { socket, tab, table } = state;
    Object.assign(state, createRoomState(), { socket, tab, table });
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

function isWaitingForSeat(state: RoomState): boolean {
    return !canAct(state) && !isConnectionLost(state);
}

function mayRejoinWithinASecond(state: RoomState): boolean {
    return isWaitingForSeat(state) && state.reconnectAttempts === 0;
}

/** Whether the owner may change the seats (bot picks, kicks): never while the start that sent them is pending. */
function canEditSeats(state: RoomState): boolean {
    return canAct(state) && !state.startPending;
}

function getShownTab({ tab, wide }: RoomState): RoomTab {
    return wide && tab === "chat" ? "players" : tab;
}

function getChatTab({ wide }: RoomState): RoomTab {
    return wide ? "players" : "chat";
}

function isChatShown(state: RoomState): boolean {
    return getShownTab(state) === getChatTab(state);
}

function showTab(state: RoomState, tab: RoomTab): void {
    state.tab = tab;
    state.chatUnread &&= !isChatShown(state);
}

function setWide(state: RoomState, wide: boolean): void {
    state.wide = wide;
    state.chatUnread &&= !isChatShown(state);
}

function countSeated(state: RoomState): number | null {
    if (state.players.length === 0) {
        return state.preview === null ? null : 1;
    }
    return state.players.filter((player) => !player.is_bot).length;
}

function getMyReadyState(state: RoomState): boolean {
    return state.players.find((player) => isMe(state, player))?.ready ?? false;
}

function trackClearedReady(
    state: RoomState,
    before: { readonly ready: boolean; readonly table: TableSettings | null },
): void {
    if (getMyReadyState(state)) {
        state.readyCleared = false;
        return;
    }
    const changed =
        before.table !== null && state.table !== null && !isSameTable(before.table, state.table);
    if (before.ready && changed) {
        state.readyCleared = true;
    }
}

function offersKick(state: RoomState, player: PlayerInfo): boolean {
    return (
        state.isOwner &&
        isSeated(state) &&
        !player.is_bot &&
        !player.is_owner &&
        !isMe(state, player)
    );
}

function dropGoneKickCandidate(state: RoomState): void {
    const candidate = state.players.find(
        (player) => !player.is_bot && player.name === state.kickCandidate,
    );
    if (candidate === undefined || !offersKick(state, candidate)) {
        state.kickCandidate = null;
    }
}

function offersBots(state: RoomState): boolean {
    return state.isOwner && isSeated(state);
}

function isOpenSeat(state: RoomState, seat: number): boolean {
    return state.players[seat]?.is_bot === true;
}

function getSeatBot(state: RoomState, seat: number): SeatPick | null {
    const unconfirmed = state.unconfirmedBots.get(seat);
    return unconfirmed === undefined ? (state.players[seat]?.bot ?? null) : unconfirmed;
}

function dropConfirmedBots(state: RoomState): void {
    for (const [seat, bot] of state.unconfirmedBots) {
        if (!isOpenSeat(state, seat) || (state.players[seat]?.bot ?? null) === bot) {
            state.unconfirmedBots.delete(seat);
        }
    }
}

function canChangeBot(state: RoomState, seat: number): boolean {
    return canEditSeats(state) && isOpenSeat(state, seat) && !state.unconfirmedBots.has(seat);
}

function countOpenSeatsWith(state: RoomState, pick: SeatPick | null): number {
    return state.players.filter((player, seat) => player.is_bot && getSeatBot(state, seat) === pick)
        .length;
}

function countPicks(state: RoomState, pick: SeatPick): number {
    return countOpenSeatsWith(state, pick);
}

function countUnpickedSeats(state: RoomState): number {
    return countOpenSeatsWith(state, null);
}

/** The bots of the level still free for one more open seat: the idle ones not picked yet, never below 0. */
function countFreeBots(state: RoomState, level: BotLevel): number {
    return Math.max(0, state.botsAvailable[level] - countPicks(state, level));
}

function findShortLevel(state: RoomState): BotLevel | undefined {
    return BOT_LEVELS.find((level) => countPicks(state, level) > state.botsAvailable[level]);
}

/** Whether the start may be sent: the server allows it and has confirmed a pick for every open seat. */
function canSendStart(state: RoomState): boolean {
    return state.canStart && state.unconfirmedBots.size === 0 && countUnpickedSeats(state) === 0;
}

function isCount(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function readBotCounts(data: unknown): BotCounts {
    const counts: BotCounts = { hard: 0, medium: 0 };
    if (!isRecord(data)) {
        return counts;
    }
    for (const level of BOT_LEVELS) {
        const count = data[level];
        if (isCount(count)) {
            counts[level] = count;
        }
    }
    return counts;
}

const SHORT_BOTS_BLOCKER = {
    hard: "room.start_blocker.hard_short",
    medium: "room.start_blocker.medium_short",
} as const satisfies Readonly<Record<BotLevel, MessageKey>>;

function describeWaitingFor(state: RoomState): string | null {
    if (state.canStart) {
        return null;
    }
    const waitingFor = state.players
        .filter((player) => !player.is_bot && !player.is_owner && !player.ready)
        .map((player) => player.name);
    return waitingFor.length === 0
        ? null
        : t("room.waiting_for", { names: formatList(waitingFor) });
}

function describeOpenSeats(state: RoomState): string | null {
    const open = countUnpickedSeats(state);
    return open === 0 ? null : t("room.start_blocker.seats_open", { count: open });
}

function describeShortage(state: RoomState): string | null {
    const level = findShortLevel(state);
    if (level === undefined) {
        return null;
    }
    return t(SHORT_BOTS_BLOCKER[level], {
        count: countPicks(state, level),
        free: state.botsAvailable[level],
    });
}

function describeStartBlocker(state: RoomState): string | null {
    return describeOpenSeats(state) ?? describeWaitingFor(state) ?? describeShortage(state);
}

function parseRoomConfig(data: unknown): RoomConfig | null {
    if (!isRecord(data)) {
        return null;
    }
    const { chat_max_length: chatMaxLength, room_name: roomName, ws_url: wsUrl } = data;
    const table = readTableSettings(data.table);
    if (
        table === null ||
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
    return { chatMaxLength, roomName, table, wsUrl };
}

function parsePlayer(data: unknown): PlayerInfo | null {
    if (!isRecord(data)) {
        return null;
    }
    const { is_bot: isBot, is_owner: isOwner, ready } = data;
    const name = readString(data, "name");
    const bot = SEAT_PICKS.find((known) => known === data.bot);
    if (
        name === null ||
        typeof ready !== "boolean" ||
        typeof isBot !== "boolean" ||
        typeof isOwner !== "boolean" ||
        (data.bot !== undefined && bot === undefined)
    ) {
        return null;
    }
    return { bot, is_bot: isBot, is_owner: isOwner, name, ready };
}

function parsePlayers(data: unknown): PlayerInfo[] | null {
    if (!Array.isArray(data)) {
        return null;
    }
    const players = data.map(parsePlayer).filter((player) => player !== null);
    return players.length === data.length ? players : null;
}

function parseRoomSnapshot(message: Record<string, unknown>): RoomSnapshot | null {
    const { can_start: canStart, settings } = message;
    const players = parsePlayers(message.players);
    const table = isRecord(settings) ? readTableSettings(settings.table) : null;
    if (
        players === null ||
        typeof canStart !== "boolean" ||
        (settings !== undefined && table === null)
    ) {
        return null;
    }
    return { botsAvailable: readBotCounts(message.bots_available), canStart, players, table };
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
    TSUMOGIRI,
    WIDE_ROOM,
    canAct,
    canChangeBot,
    canEditSeats,
    canSendStart,
    countFreeBots,
    countPicks,
    countSeated,
    createRoomState,
    describeStartBlocker,
    dropConfirmedBots,
    dropGoneKickCandidate,
    findShortLevel,
    getChatTab,
    getMyReadyState,
    getSeatBot,
    getShownTab,
    hasEnded,
    isChatShown,
    isConnectionLost,
    isWaitingForSeat,
    mayRejoinWithinASecond,
    isCount,
    isMe,
    isSeated,
    offersBots,
    offersKick,
    parseRoomConfig,
    parseRoomSnapshot,
    readBotCounts,
    readRoomConfigAnswer,
    resetSeat,
    setWide,
    showTab,
    trackClearedReady,
};
export type {
    BotCounts,
    BotLevel,
    BotPicks,
    ConnectionStatus,
    GameReopen,
    PageError,
    PlayerInfo,
    RoomConfig,
    RoomConfigAnswer,
    RoomPreview,
    RoomSnapshot,
    RoomState,
    RoomTab,
    SeatPick,
    ShareOutcome,
};
