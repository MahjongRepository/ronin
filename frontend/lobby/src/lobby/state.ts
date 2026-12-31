import { isCount, isRecord } from "@/api";
import { type SessionUser } from "@/app/session";
import { type CurrentGame } from "@/current-games";
import { FOUR_PLAYER, type GameMode, SANMA, gameModeOfRoom } from "@/game-modes";
import { type MessageKey } from "@/i18n";
import { type RankedModes, type RankedWaiting } from "@/lobby/ranked";
import { loadShownMode } from "@/lobby/shown-mode";
import { type LastTable, lastTableStore } from "@/room/last-table";
import { type BotCounts, readBotCounts } from "@/room/state";
import { type LiveGameReturn, createLiveGameReturn } from "@/session";
import { type TableSettings, readTableSettings } from "@/table-settings";

export interface LobbyPlayer {
    readonly isBot: boolean;
    readonly name: string;
}

export interface LobbyRoom {
    readonly mode: GameMode;
    readonly name: string;
    readonly numAiPlayers: number;
    readonly playerCount: number;
    readonly players: readonly LobbyPlayer[];
    readonly roomId: string;
    readonly table: TableSettings;
}

export interface LobbyRooms {
    readonly myRoomId: string | null;
    readonly rooms: readonly LobbyRoom[];
}

export type LobbyAccount =
    | { readonly kind: "loading" }
    | { readonly kind: "failed" }
    | { readonly kind: "loaded"; readonly user: SessionUser | null };

export type ModeBotCounts = Readonly<Record<GameMode["gameType"], BotCounts>>;

export function readModeBotCounts(message: Record<string, unknown>): ModeBotCounts {
    return {
        [FOUR_PLAYER.gameType]: readBotCounts(message, FOUR_PLAYER.botCountsKey),
        [SANMA.gameType]: readBotCounts(message, SANMA.botCountsKey),
    };
}

export interface TableCreation {
    readonly mode: GameMode;
    readonly shownRooms: LobbyRooms | null;
}

export interface BotGameStart {
    openGame: (() => void) | null;
}

export interface LobbyState {
    account: LobbyAccount;
    botGame: BotGameStart | null;
    botsAvailable: ModeBotCounts | null;
    characterSaveFailed: boolean;
    characterSaving: boolean;
    creating: TableCreation | null;
    failure: MessageKey | null;
    games: CurrentGame[] | null;
    gamesUnavailable: boolean;
    lastTable: LastTable | null;
    loadFailed: boolean;
    maintenance: boolean;
    readonly notice: MessageKey | null;
    readonly liveGame: LiveGameReturn;
    online: number;
    ranked: RankedModes | null;
    rankedLoadFailed: boolean;
    rankedWaiting: RankedWaiting;
    rooms: LobbyRooms | null;
    shownMode: GameMode;
}

const LOBBY_NOTICES: ReadonlyMap<string, MessageKey> = new Map([
    ["table_gone", "lobby.notice.table_gone"],
]);

export function createLobbyState(notice: MessageKey | null): LobbyState {
    return {
        account: { kind: "loading" },
        botGame: null,
        botsAvailable: null,
        characterSaveFailed: false,
        characterSaving: false,
        creating: null,
        failure: null,
        games: null,
        gamesUnavailable: false,
        lastTable: lastTableStore.load(),
        liveGame: createLiveGameReturn(),
        loadFailed: false,
        maintenance: false,
        notice,
        online: 0,
        ranked: null,
        rankedLoadFailed: false,
        rankedWaiting: {},
        rooms: null,
        shownMode: loadShownMode(),
    };
}

/** The rooms the page lists: while a table is being created, the list as it was when the creation began. */
export function shownRooms(state: LobbyState): LobbyRooms | null {
    return state.creating === null ? state.rooms : state.creating.shownRooms;
}

export function needsCharacter(account: LobbyAccount): boolean {
    return (
        account.kind === "loaded" &&
        account.user !== null &&
        !account.user.isGuest &&
        account.user.character === null
    );
}

export function noticeFromUrl(url: URL): MessageKey | null {
    return LOBBY_NOTICES.get(url.searchParams.get("notice") ?? "") ?? null;
}

function parsePlayer(value: unknown): LobbyPlayer | null {
    if (!isRecord(value) || typeof value.name !== "string" || typeof value.is_bot !== "boolean") {
        return null;
    }
    return { isBot: value.is_bot, name: value.name };
}

function parseRoom(value: unknown): LobbyRoom | null {
    if (!isRecord(value) || !Array.isArray(value.players)) {
        return null;
    }
    const {
        name,
        num_ai_players: numAiPlayers,
        player_count: playerCount,
        room_id: roomId,
    } = value;
    const mode = gameModeOfRoom(value.mode);
    const players = value.players.map(parsePlayer);
    const table = readTableSettings(value.table);
    if (
        mode === null ||
        typeof roomId !== "string" ||
        typeof name !== "string" ||
        !isCount(playerCount) ||
        !isCount(numAiPlayers) ||
        players.includes(null) ||
        table === null
    ) {
        return null;
    }
    return {
        mode,
        name,
        numAiPlayers,
        playerCount,
        players: players.filter((player) => player !== null),
        roomId,
        table,
    };
}

export function parseLobbyRooms(data: unknown): LobbyRooms | null {
    if (!isRecord(data) || !Array.isArray(data.rooms)) {
        return null;
    }
    const myRoomId = data.my_room;
    const rooms = data.rooms.map(parseRoom);
    if ((myRoomId !== null && typeof myRoomId !== "string") || rooms.includes(null)) {
        return null;
    }
    return { myRoomId, rooms: rooms.filter((room) => room !== null) };
}

export function parseLobbyWsUrl(data: unknown): string | null {
    return isRecord(data) && typeof data.lobby_ws_url === "string" && data.lobby_ws_url !== ""
        ? data.lobby_ws_url
        : null;
}

export const MAINTENANCE_MODE = "maintenance_mode";

export function parseMaintenanceMode(data: unknown): boolean {
    return isRecord(data) && data.maintenance_mode === true;
}

export function parseCreatedRoomId(data: unknown): string | null {
    return isRecord(data) && typeof data.room_id === "string" && data.room_id !== ""
        ? data.room_id
        : null;
}

export interface SeatedTable {
    readonly mode: GameMode | null;
    readonly name: string | null;
    readonly roomId: string;
}

export function seatedTable(rooms: LobbyRooms): SeatedTable | null {
    if (rooms.myRoomId === null) {
        return null;
    }
    const listed = rooms.rooms.find((room) => room.roomId === rooms.myRoomId);
    return {
        mode: listed?.mode ?? null,
        name: listed?.name ?? null,
        roomId: rooms.myRoomId,
    };
}

export function roomPath(roomId: string): string {
    return `/rooms/${encodeURIComponent(roomId)}`;
}
