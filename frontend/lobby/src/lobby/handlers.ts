import { type CharacterId } from "@ronin/shared/characters";

import { type ApiResult, apiGet, apiPost, isRecord, logFailedRequest } from "@/api";
import { type SessionUser, fetchSession } from "@/app/session";
import { saveCharacter } from "@/character/picker";
import { type BotLevel, type GameMode } from "@/game-modes";
import { type MessageKey } from "@/i18n";
import { afterGameStartSound } from "@/lobby-sounds";
import { parseRankedModes } from "@/lobby/ranked";
import {
    type BotGameStart,
    type LobbyRooms,
    type LobbyState,
    MAINTENANCE_MODE,
    parseCreatedRoomId,
    parseLobbyRooms,
    parseLobbyWsUrl,
    parseMaintenanceMode,
    roomPath,
} from "@/lobby/state";
import { OCCUPANCY_TEXT, isOccupancyCode } from "@/occupancy-errors";
import { handOverCreatedRoom } from "@/room/created-room";
import { type LastTable } from "@/room/last-table";
import { type RoomConfig, type RoomPreview, parseRoomConfig, unlimitedLevels } from "@/room/state";
import {
    GAME_REOPEN_OFFER_MS,
    type GameStart,
    enterGameKeepingPage,
    gamePageUrl,
    readGameStart,
} from "@/session";
import { savedTableStore } from "@/table-settings";

const BOT_GAME_ANSWER_TIMEOUT_MS = 15_000;

export interface LobbyViewContext {
    readonly isDisposed: () => boolean;
    readonly navigate: (url: string) => void;
    readonly render: () => void;
}

interface RoomsAnswer {
    readonly lobbyWsUrl: string;
    readonly maintenance: boolean;
    readonly rooms: LobbyRooms;
}

function readRoomsAnswer(result: ApiResult): RoomsAnswer | null {
    const rooms = result.ok ? parseLobbyRooms(result.data) : null;
    const lobbyWsUrl = result.ok ? parseLobbyWsUrl(result.data) : null;
    if (rooms === null || lobbyWsUrl === null) {
        logFailedRequest("lobby rooms not loaded", result);
        return null;
    }
    return { lobbyWsUrl, maintenance: parseMaintenanceMode(result.data), rooms };
}

export async function loadRooms(
    state: LobbyState,
    context: LobbyViewContext,
): Promise<string | null> {
    const result = await apiGet("/api/lobby/rooms");
    if (context.isDisposed()) {
        return null;
    }
    const answer = readRoomsAnswer(result);
    if (answer === null) {
        state.loadFailed = true;
        state.gamesUnavailable = true;
    } else {
        state.rooms = answer.rooms;
        state.maintenance = answer.maintenance;
    }
    context.render();
    return answer?.lobbyWsUrl ?? null;
}

export async function loadRanked(state: LobbyState, context: LobbyViewContext): Promise<void> {
    state.rankedLoadFailed = false;
    const result = await apiGet("/api/lobby/ranked");
    if (context.isDisposed()) {
        return;
    }
    const ranked = result.ok ? parseRankedModes(result.data) : null;
    if (ranked === null) {
        console.error("ranks not loaded", result.ok ? "invalid answer" : result.error);
        state.rankedLoadFailed = true;
    } else {
        state.ranked = ranked;
    }
    context.render();
}

interface NewRoom {
    readonly config: RoomConfig | null;
    readonly roomId: string;
}

type NewRoomAnswer = NewRoom | typeof MAINTENANCE_MODE | null;

async function postNewRoom(mode: GameMode): Promise<NewRoomAnswer> {
    const result = await apiPost("/api/lobby/rooms", {
        mode: mode.roomMode,
        table: savedTableStore.load() ?? undefined,
    });
    if (!result.ok && result.error === MAINTENANCE_MODE) {
        return MAINTENANCE_MODE;
    }
    const roomId = result.ok ? parseCreatedRoomId(result.data) : null;
    if (roomId === null) {
        logFailedRequest("room not created", result);
        return null;
    }
    return { config: parseRoomConfig(result.data), roomId };
}

function accountName(state: LobbyState): string | null {
    return state.account.kind === "loaded" ? (state.account.user?.username ?? null) : null;
}

function previewOf(state: LobbyState, mode: GameMode): RoomPreview | null {
    const playerName = accountName(state);
    if (playerName === null) {
        return null;
    }
    const counts = state.botsAvailable?.[mode.gameType];
    return { playerName, unlimitedLevels: counts === undefined ? [] : unlimitedLevels(counts) };
}

function enterCreatedRoom(state: LobbyState, context: LobbyViewContext, room: NewRoomAnswer): void {
    if (room === MAINTENANCE_MODE) {
        state.creating = null;
        state.maintenance = true;
        context.render();
        return;
    }
    if (room === null) {
        state.creating = null;
        state.failure = "lobby.error.create_failed";
        context.render();
        return;
    }
    if (room.config !== null) {
        handOverCreatedRoom(room.roomId, {
            config: room.config,
            preview: previewOf(state, room.config.mode),
        });
    }
    context.navigate(roomPath(room.roomId));
}

export async function createRoom(
    state: LobbyState,
    context: LobbyViewContext,
    mode: GameMode,
): Promise<void> {
    if (state.creating !== null || state.botGame !== null) {
        return;
    }
    state.creating = { mode, shownRooms: state.rooms };
    state.failure = null;
    context.render();
    const room = await postNewRoom(mode);
    if (!context.isDisposed()) {
        enterCreatedRoom(state, context, room);
    }
}

function botGameFailure(code: string): MessageKey {
    if (isOccupancyCode(code)) {
        return OCCUPANCY_TEXT[code];
    }
    switch (code) {
        case "bots_unavailable": {
            return "lobby.error.bots_unavailable";
        }
        case "game_server_full": {
            return "room.error.game_server_full";
        }
        default: {
            return "lobby.error.start_failed";
        }
    }
}

function refuseBotGame(state: LobbyState, context: LobbyViewContext, result: ApiResult): void {
    state.botGame = null;
    if (!result.ok && result.error === MAINTENANCE_MODE) {
        state.maintenance = true;
    } else {
        logFailedRequest("bot game not started", result);
        state.failure = botGameFailure(result.ok ? "" : result.error);
    }
    context.render();
}

function openBotGame(
    botGame: BotGameStart,
    start: GameStart,
    isCurrent: () => boolean,
    render: () => void,
): void {
    setTimeout(() => {
        if (isCurrent()) {
            botGame.openGame = () => window.location.assign(gamePageUrl(start));
            render();
        }
    }, GAME_REOPEN_OFFER_MS);
    afterGameStartSound(() => {
        if (isCurrent()) {
            enterGameKeepingPage(start);
        }
    });
}

type BotGameRequest = { readonly level: BotLevel; readonly mode: GameMode["roomMode"] } | LastTable;

export async function startBotGame(
    state: LobbyState,
    context: LobbyViewContext,
    request: BotGameRequest,
): Promise<void> {
    if (state.creating !== null || state.botGame !== null) {
        return;
    }
    const botGame: BotGameStart = { openGame: null };
    function isCurrent(): boolean {
        return state.botGame === botGame && !context.isDisposed();
    }
    state.botGame = botGame;
    state.failure = null;
    context.render();
    const result = await apiPost(
        "/api/lobby/bot-games",
        request,
        AbortSignal.timeout(BOT_GAME_ANSWER_TIMEOUT_MS),
    );
    if (!isCurrent()) {
        return;
    }
    if (!result.ok) {
        refuseBotGame(state, context, result);
        return;
    }
    const start = isRecord(result.data) ? readGameStart(result.data) : null;
    if (start === null) {
        refuseBotGame(state, context, result);
        return;
    }
    openBotGame(botGame, start, isCurrent, context.render);
}

export async function loadAccount(state: LobbyState, context: LobbyViewContext): Promise<void> {
    state.account = { kind: "loading" };
    context.render();
    const session = await fetchSession();
    if (context.isDisposed()) {
        return;
    }
    state.account = session === null ? { kind: "failed" } : { kind: "loaded", user: session.user };
    context.render();
}

function showSavedCharacter(state: LobbyState, user: SessionUser, saved: CharacterId | null): void {
    state.characterSaving = false;
    state.characterSaveFailed = saved === null;
    if (saved !== null) {
        state.account = { kind: "loaded", user: { ...user, character: saved } };
    }
}

export async function pickCharacter(
    state: LobbyState,
    context: LobbyViewContext,
    character: CharacterId,
): Promise<void> {
    const { account } = state;
    if (state.characterSaving || account.kind !== "loaded" || account.user === null) {
        return;
    }
    const { user } = account;
    state.characterSaving = true;
    state.characterSaveFailed = false;
    context.render();
    const saved = await saveCharacter(character);
    if (!context.isDisposed()) {
        showSavedCharacter(state, user, saved);
        context.render();
    }
}
