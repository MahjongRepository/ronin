import { type ApiResult, isRecord } from "@/api";
import { type ChatEntry } from "@/chat";
import { type MessageKey, formatList, t } from "@/i18n";
import { type LobbySocket, type SocketStatus } from "@/lobby-socket";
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
    is_owner: boolean;
}

type ConnectionStatus = SocketStatus | "connecting";

const BOT_LEVELS = ["medium", "hard"] as const;

type BotLevel = (typeof BOT_LEVELS)[number];

type BotCounts = Record<BotLevel, number>;

const TSUMOGIRI = "tsumogiri";

type SeatPick = BotLevel | typeof TSUMOGIRI;

interface BotPicks {
    readonly bots: Readonly<Partial<BotCounts>>;
    readonly tsumogiri: number;
}

interface RoomSettings {
    readonly bots: BotCounts;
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
    presetPicksApplied: boolean;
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
    reconnectAttempts: number;
    readyCleared: boolean;
    reconnecting: boolean;
    socket: LobbySocket | null;
    seatPicks: Map<number, SeatPick>;
    botsAvailable: BotCounts;
    startFailure: string | null;
    startPending: boolean;
    startPicks: BotPicks | null;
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
        presetPicksApplied: false,
        preview,
        readyCleared: false,
        reconnectAttempts: 0,
        reconnecting: false,
        savedTable: savedTableStore.load(),
        seatPicks: new Map(),
        shareAttempt: 0,
        shareOutcome: null,
        shareOutcomeTimer: null,
        socket: null,
        startFailure: null,
        startPending: false,
        startPicks: null,
        tab: "players",
        table,
        tableSavedTimer: null,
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

function pickSeat(state: RoomState, seat: number, pick: SeatPick): void {
    if (isOpenSeat(state, seat)) {
        state.seatPicks.set(seat, pick);
    }
}

/** Seeds a remembered table's picks into the open seats in seat order, as many as fit, once, so a rejoin keeps the owner's edits. */
function applyPresetPicks(state: RoomState, settings: RoomSettings): void {
    if (state.presetPicksApplied) {
        return;
    }
    const picks: SeatPick[] = [
        ...BOT_LEVELS.flatMap((level) => Array<SeatPick>(settings.bots[level]).fill(level)),
        ...Array<SeatPick>(settings.tsumogiri).fill(TSUMOGIRI),
    ];
    const openSeats = [...state.players.keys()].filter((seat) => isOpenSeat(state, seat));
    for (const [index, seat] of openSeats.entries()) {
        const pick = picks[index];
        if (pick !== undefined) {
            pickSeat(state, seat, pick);
        }
    }
    state.presetPicksApplied = true;
}

function moveClosedSeatPicks(state: RoomState): void {
    const displaced = [...state.seatPicks.entries()]
        .filter(([seat]) => !isOpenSeat(state, seat))
        .toSorted(([left], [right]) => left - right);
    for (const [seat, pick] of displaced) {
        state.seatPicks.delete(seat);
        const free = state.players.findIndex(
            (player, index) => player.is_bot && !state.seatPicks.has(index),
        );
        if (free !== -1) {
            state.seatPicks.set(free, pick);
        }
    }
}

function countPicks(state: RoomState, pick: SeatPick): number {
    return [...state.seatPicks.values()].filter((picked) => picked === pick).length;
}

function countUnpickedSeats(state: RoomState): number {
    return state.players.filter((player, seat) => player.is_bot && !state.seatPicks.has(seat))
        .length;
}

/** The bots of the level still free for one more open seat: the idle ones not picked yet, never below 0. */
function countFreeBots(state: RoomState, level: BotLevel): number {
    return Math.max(0, state.botsAvailable[level] - countPicks(state, level));
}

function findShortLevel(state: RoomState): BotLevel | undefined {
    return BOT_LEVELS.find((level) => countPicks(state, level) > state.botsAvailable[level]);
}

/** Whether the start may be sent: the server allows it and every open seat has a pick. */
function canSendStart(state: RoomState): boolean {
    return state.canStart && countUnpickedSeats(state) === 0;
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

function readRoomSettings(data: unknown): RoomSettings | null {
    if (!isRecord(data) || !isRecord(data.bots) || !isCount(data.tsumogiri)) {
        return null;
    }
    return { bots: readBotCounts(data.bots), tsumogiri: data.tsumogiri };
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
    applyPresetPicks,
    canAct,
    canEditSeats,
    canSendStart,
    countFreeBots,
    countPicks,
    countSeated,
    createRoomState,
    describeStartBlocker,
    dropGoneKickCandidate,
    findShortLevel,
    getChatTab,
    getMyReadyState,
    getShownTab,
    hasEnded,
    isChatShown,
    isConnectionLost,
    isWaitingForSeat,
    mayRejoinWithinASecond,
    isCount,
    isMe,
    isSeated,
    moveClosedSeatPicks,
    offersBots,
    offersKick,
    parseRoomConfig,
    pickSeat,
    readBotCounts,
    readRoomConfigAnswer,
    readRoomSettings,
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
    RoomState,
    RoomTab,
    SeatPick,
    ShareOutcome,
};
