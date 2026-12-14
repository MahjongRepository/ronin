import { type CharacterId } from "@ronin/shared/characters";

import { type ApiResult, apiGet, apiPost } from "@/api";
import { type SessionUser, fetchSession } from "@/app/session";
import { saveCharacter } from "@/character/picker";
import {
    type LobbyRooms,
    type LobbyState,
    parseCreatedRoomId,
    parseGamesWsUrl,
    parseLobbyRooms,
    roomPath,
} from "@/lobby/state";
import { saveStartIntent } from "@/room/start-intent";
import { type BotLevel } from "@/room/state";

export interface LobbyViewContext {
    readonly isDisposed: () => boolean;
    readonly navigate: (url: string) => void;
    readonly render: () => void;
}

interface RoomsAnswer {
    readonly gamesWsUrl: string;
    readonly rooms: LobbyRooms;
}

function readRoomsAnswer(result: ApiResult): RoomsAnswer | null {
    const rooms = result.ok ? parseLobbyRooms(result.data) : null;
    const gamesWsUrl = result.ok ? parseGamesWsUrl(result.data) : null;
    if (rooms === null || gamesWsUrl === null) {
        console.error("lobby rooms not loaded", result.ok ? "invalid answer" : result.error);
        return null;
    }
    return { gamesWsUrl, rooms };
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
    }
    context.render();
    return answer?.gamesWsUrl ?? null;
}

async function postNewRoom(): Promise<string | null> {
    const result = await apiPost("/api/lobby/rooms", {});
    const roomId = result.ok ? parseCreatedRoomId(result.data) : null;
    if (roomId === null) {
        console.error("room not created", result.ok ? "invalid answer" : result.error);
    }
    return roomId;
}

interface CreatedRoom {
    readonly botLevel: BotLevel | null;
    readonly roomId: string;
}

function enterCreatedRoom(
    state: LobbyState,
    context: LobbyViewContext,
    created: CreatedRoom | null,
): void {
    state.creating = false;
    if (created === null) {
        state.createFailed = true;
        context.render();
        return;
    }
    if (created.botLevel !== null) {
        saveStartIntent(created.roomId, created.botLevel);
    }
    context.navigate(roomPath(created.roomId));
}

export async function createRoom(
    state: LobbyState,
    context: LobbyViewContext,
    botLevel: BotLevel | null = null,
): Promise<void> {
    if (state.creating) {
        return;
    }
    state.creating = true;
    state.createFailed = false;
    context.render();
    const roomId = await postNewRoom();
    if (!context.isDisposed()) {
        enterCreatedRoom(state, context, roomId === null ? null : { botLevel, roomId });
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

function savingUser(state: LobbyState): SessionUser | null {
    const { account } = state;
    return state.characterSaving || account.kind !== "loaded" ? null : account.user;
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
    const user = savingUser(state);
    if (user === null) {
        return;
    }
    state.characterSaving = true;
    state.characterSaveFailed = false;
    context.render();
    const saved = await saveCharacter(character);
    if (!context.isDisposed()) {
        showSavedCharacter(state, user, saved);
        context.render();
    }
}
