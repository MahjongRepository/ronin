import { type CharacterId } from "@ronin/shared/characters";

import { type ApiResult, apiGet, apiPost } from "@/api";
import { type SessionUser, fetchSession } from "@/app/session";
import { saveCharacter } from "@/character/picker";
import {
    CUSTOM_TABLE,
    type LobbyRooms,
    type LobbyState,
    MAINTENANCE_MODE,
    parseCreatedRoomId,
    parseLobbyRooms,
    parseLobbyWsUrl,
    parseMaintenanceMode,
    roomPath,
} from "@/lobby/state";
import { handOverCreatedRoom } from "@/room/created-room";
import { saveStartIntent } from "@/room/start-intent";
import { type BotLevel, type RoomConfig, parseRoomConfig } from "@/room/state";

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
        console.error("lobby rooms not loaded", result.ok ? "invalid answer" : result.error);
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
    } else {
        state.rooms = answer.rooms;
        state.maintenance = answer.maintenance;
    }
    context.render();
    return answer?.lobbyWsUrl ?? null;
}

interface NewRoom {
    readonly config: RoomConfig | null;
    readonly roomId: string;
}

type NewRoomAnswer = NewRoom | typeof MAINTENANCE_MODE | null;

async function postNewRoom(startsAtOnce: boolean): Promise<NewRoomAnswer> {
    const result = await apiPost("/api/lobby/rooms", { listed: !startsAtOnce });
    if (!result.ok && result.error === MAINTENANCE_MODE) {
        return MAINTENANCE_MODE;
    }
    const roomId = result.ok ? parseCreatedRoomId(result.data) : null;
    if (roomId === null) {
        console.error("room not created", result.ok ? "invalid answer" : result.error);
        return null;
    }
    return { config: parseRoomConfig(result.data), roomId };
}

function accountName(state: LobbyState): string | null {
    return state.account.kind === "loaded" ? (state.account.user?.username ?? null) : null;
}

function enterCreatedRoom(
    state: LobbyState,
    context: LobbyViewContext,
    room: NewRoomAnswer,
    botLevel: BotLevel | null,
): void {
    if (room === MAINTENANCE_MODE) {
        state.creating = null;
        state.maintenance = true;
        context.render();
        return;
    }
    if (room === null) {
        state.creating = null;
        state.createFailed = true;
        context.render();
        return;
    }
    if (botLevel !== null) {
        saveStartIntent(room.roomId, botLevel);
    }
    if (room.config !== null) {
        const playerName = accountName(state);
        handOverCreatedRoom(room.roomId, {
            config: room.config,
            preview: playerName === null ? null : { playerName },
        });
    }
    context.navigate(roomPath(room.roomId));
}

export async function createRoom(
    state: LobbyState,
    context: LobbyViewContext,
    botLevel: BotLevel | null = null,
): Promise<void> {
    if (state.creating !== null) {
        return;
    }
    state.creating = { kind: botLevel ?? CUSTOM_TABLE, shownRooms: state.rooms };
    state.createFailed = false;
    context.render();
    const room = await postNewRoom(botLevel !== null);
    if (!context.isDisposed()) {
        enterCreatedRoom(state, context, room, botLevel);
    }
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
