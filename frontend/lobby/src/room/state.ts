import { type ApiResult, isCount, isRecord, readString } from "@/api";
import { type ChatEntry } from "@/chat";
import { BOT_LEVELS, type BotLevel, type GameMode, gameModeOfRoom } from "@/game-modes";
import { type ConnectionStatus } from "@/socket-session";
import {
    type TableSettings,
    isSameTable,
    readTableSettings,
    savedTableStore,
} from "@/table-settings";

interface PlayerInfo {
    name: string;
    ready: boolean;
    is_bot: boolean;
    bot?: BotLevel;
    is_owner: boolean;
}

type BotCounts = Record<BotLevel, number>;

interface BotPicks {
    readonly bots: Readonly<Partial<BotCounts>>;
}

type ShareOutcome = "copied" | "failed";

interface PageError {
    code: string;
    seatedRoomId?: string;
}

interface RoomConfig {
    readonly chatMaxLength: number;
    readonly mode: GameMode;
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
    readonly unlimitedLevels: readonly BotLevel[];
}

type RoomTab = "players" | "chat" | "settings";

type RoomConfigAnswer =
    | { readonly kind: "open"; readonly config: RoomConfig }
    | { readonly kind: "gone"; readonly gameUrl: string | null }
    | { readonly kind: "failed" };

const ROOM_NOT_FOUND = "room_not_found";

const WIDE_ROOM = "not all and (max-width: 768px)";

const PAGE_ERROR = {
    GAME_START_INVALID: "game_start_invalid",
    JOIN_RETRIES_EXHAUSTED: "join_retries_exhausted",
    PAGE_SETUP_FAILED: "page_setup_failed",
} as const;

type StartRequest = "start_game" | "start_test_play";

interface RoomState {
    readonly mode: GameMode | null;
    players: PlayerInfo[];
    chatMessages: ChatEntry[];
    chatUnread: boolean;
    connectionStatus: ConnectionStatus;
    isOwner: boolean;
    canStart: boolean;
    currentPlayerName: string;
    preview: RoomPreview | null;
    joinRetries: number;
    gameReopen: GameReopen | null;
    handedOff: boolean;
    kickCandidate: string | null;
    pageError: PageError | null;
    unconfirmedBots: Map<number, BotLevel | null>;
    reconnectAttempts: number;
    readyCleared: boolean;
    reconnecting: boolean;
    botsAvailable: BotCounts;
    startFailure: string | null;
    startPending: StartRequest | null;
    tab: RoomTab;
    table: TableSettings | null;
    savedTable: TableSettings | null;
    tableJustSaved: boolean;
    tableSaveFailed: boolean;
    shareAttempt: number;
    shareOutcome: ShareOutcome | null;
    wide: boolean;
}

function createRoomState(
    wide: boolean,
    preview: RoomPreview | null = null,
    table: TableSettings | null = null,
    mode: GameMode | null = null,
): RoomState {
    return {
        botsAvailable: { easy: 0, hard: 0, medium: 0 },
        canStart: false,
        chatMessages: [],
        chatUnread: false,
        connectionStatus: "connecting",
        currentPlayerName: "",
        gameReopen: null,
        handedOff: false,
        isOwner: false,
        joinRetries: 0,
        kickCandidate: null,
        mode,
        pageError: null,
        players: [],
        preview,
        readyCleared: false,
        reconnectAttempts: 0,
        reconnecting: false,
        savedTable: savedTableStore.load(),
        shareAttempt: 0,
        shareOutcome: null,
        startFailure: null,
        startPending: null,
        tab: "players",
        table,
        tableJustSaved: false,
        tableSaveFailed: false,
        unconfirmedBots: new Map(),
        wide,
    };
}

function resetSeat(state: RoomState): void {
    const { mode, tab, table, wide } = state;
    Object.assign(state, createRoomState(wide, null, table, mode), { tab });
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
    return state.connectionStatus === "disconnected" && state.pageError === null;
}

function isWaitingForSeat(state: RoomState): boolean {
    return !canAct(state) && !isConnectionLost(state);
}

function mayRejoinWithinASecond(state: RoomState): boolean {
    return isWaitingForSeat(state) && state.reconnectAttempts === 0;
}

/** Whether the owner may change the seats (bot picks, kicks): never while the start that sent them is pending. */
function canEditSeats(state: RoomState): boolean {
    return canAct(state) && state.startPending === null;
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

function getSeatBot(state: RoomState, seat: number): BotLevel | null {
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

function countOpenSeatsWith(state: RoomState, pick: BotLevel | null): number {
    return state.players.filter((player, seat) => player.is_bot && getSeatBot(state, seat) === pick)
        .length;
}

function countPicks(state: RoomState, pick: BotLevel): number {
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

function isHosting(state: RoomState): boolean {
    return state.isOwner || state.preview !== null;
}

function offersTestPlay(state: RoomState): boolean {
    return isHosting(state) && countSeated(state) === 1;
}

/** Whether the start may be sent: the server allows it and has confirmed a pick for every open seat. */
function canSendStart(state: RoomState): boolean {
    return state.canStart && state.unconfirmedBots.size === 0 && countUnpickedSeats(state) === 0;
}

function readBotCounts(
    message: Record<string, unknown>,
    countsKey: GameMode["botCountsKey"],
): BotCounts {
    const { [countsKey]: standby, server_bots: serverBots } = message;
    function countOf(level: BotLevel): number {
        if (Array.isArray(serverBots) && serverBots.includes(level)) {
            return Infinity;
        }
        const count = isRecord(standby) ? standby[level] : 0;
        return isCount(count) ? count : 0;
    }
    return { easy: countOf("easy"), hard: countOf("hard"), medium: countOf("medium") };
}

function unlimitedLevels(counts: BotCounts): BotLevel[] {
    return BOT_LEVELS.filter((level) => counts[level] === Infinity);
}

function parseRoomConfig(data: unknown): RoomConfig | null {
    if (!isRecord(data)) {
        return null;
    }
    const { chat_max_length: chatMaxLength, room_name: roomName, ws_url: wsUrl } = data;
    const mode = gameModeOfRoom(data.mode);
    const table = readTableSettings(data.table);
    if (
        mode === null ||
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
    return { chatMaxLength, mode, roomName, table, wsUrl };
}

function parsePlayer(data: unknown): PlayerInfo | null {
    if (!isRecord(data)) {
        return null;
    }
    const { is_bot: isBot, is_owner: isOwner, ready } = data;
    const name = readString(data, "name");
    const bot = BOT_LEVELS.find((known) => known === data.bot);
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
    return {
        botsAvailable: readBotCounts(message, "bots_available"),
        canStart,
        players,
        table,
    };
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
    PAGE_ERROR,
    WIDE_ROOM,
    canAct,
    canChangeBot,
    canEditSeats,
    canSendStart,
    countFreeBots,
    countPicks,
    countSeated,
    countUnpickedSeats,
    createRoomState,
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
    isHosting,
    isWaitingForSeat,
    mayRejoinWithinASecond,
    isMe,
    isSeated,
    offersBots,
    offersKick,
    offersTestPlay,
    parseRoomConfig,
    parseRoomSnapshot,
    readBotCounts,
    readRoomConfigAnswer,
    resetSeat,
    setWide,
    showTab,
    trackClearedReady,
    unlimitedLevels,
};
export type {
    BotCounts,
    BotPicks,
    GameReopen,
    PageError,
    PlayerInfo,
    RoomConfig,
    RoomConfigAnswer,
    RoomPreview,
    RoomSnapshot,
    RoomState,
    RoomTab,
    ShareOutcome,
};
