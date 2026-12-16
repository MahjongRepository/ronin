import { type CharacterId } from "@ronin/shared/characters";
import { type MountedView } from "@ronin/shared/router";

import { redrawElapsedTimes } from "@/current-games";
import {
    type LobbyViewContext,
    createRoom,
    loadAccount,
    loadRooms,
    pickCharacter,
} from "@/lobby/handlers";
import { watchLobbyFeed } from "@/lobby/lobby-feed";
import { type LobbyState, createLobbyState, noticeFromUrl } from "@/lobby/state";
import { renderLobby } from "@/lobby/ui";
import { type BotLevel } from "@/room/state";
import { returnToGame, showPlaying } from "@/session";

export interface LobbyViewDeps {
    readonly navigate: (url: string) => void;
}

function dropNoticeFromUrl(url: URL): void {
    if (!url.searchParams.has("notice")) {
        return;
    }
    const clean = new URL(url);
    clean.searchParams.delete("notice");
    window.history.replaceState(window.history.state, "", clean);
}

function loadLobby(state: LobbyState, context: LobbyViewContext): () => void {
    void loadAccount(state, context);
    let stop: (() => void) | null = null;
    let stopped = false;
    void loadRooms(state, context).then((lobbyWsUrl) => {
        if (lobbyWsUrl === null || stopped) {
            return;
        }
        stop = watchLobbyFeed(lobbyWsUrl, {
            showGames: (games, botsAvailable, playing) => {
                state.games = games;
                state.botsAvailable = botsAvailable;
                if (playing !== null) {
                    showPlaying(state.liveGame, playing);
                }
                context.render();
            },
            showRooms: (rooms) => {
                state.rooms = rooms;
                context.render();
            },
        });
    });
    return () => {
        stopped = true;
        stop?.();
    };
}

export function mountLobbyView(host: HTMLElement, url: URL, deps: LobbyViewDeps): MountedView {
    const state = createLobbyState(noticeFromUrl(url));
    let disposed = false;
    const context = {
        isDisposed: () => disposed,
        navigate: deps.navigate,
        render,
    };
    const actions = {
        createRoom: () => void createRoom(state, context),
        pickCharacter: (character: CharacterId) => void pickCharacter(state, context, character),
        playWithBots: (level: BotLevel) => void createRoom(state, context, level),
        reloadAccount: () => void loadAccount(state, context),
        returnToGame: () => void returnToGame(state.liveGame, context),
    };

    function render(): void {
        renderLobby(host, state, actions);
    }

    dropNoticeFromUrl(url);
    render();
    const stopWatchingGames = loadLobby(state, context);
    const stopElapsedRedraw = redrawElapsedTimes(render);
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
            stopWatchingGames();
            stopElapsedRedraw();
        },
    };
}
