import { type MountedView } from "@ronin/shared/router";

import { apiGet } from "@/api";
import { type Session, fetchSession } from "@/app/session";
import { type GameMode } from "@/game-modes";
import { rememberPlayersList } from "@/stats/list-address";
import {
    type PlayerColumn,
    type PlayersListState,
    createPlayersListState,
    nextPlayersSort,
    parsePlayers,
    playersListAddress,
    playersListInMode,
    playersListPage,
} from "@/stats/state";
import { type PlayersListActions, renderPlayersList } from "@/stats/ui";

async function loadPlayers(state: PlayersListState): Promise<void> {
    const result = await apiGet("/api/lobby/stats/players");
    state.players = result.ok ? parsePlayers(result.data) : null;
    if (state.players === null) {
        console.error("players stats not loaded", result.ok ? "invalid answer" : result.error);
    }
    state.loadFailed = state.players === null;
}

async function loadList(
    state: PlayersListState,
    sessionLoaded: Promise<Session | null>,
): Promise<void> {
    const [session] = await Promise.all([sessionLoaded, loadPlayers(state)]);
    state.username = session?.user?.username ?? null;
    state.loadFailed ||= session === null;
}

function settleLoadedPage(state: PlayersListState): void {
    if (state.players !== null) {
        state.playersPage = playersListPage(state, state.players).index;
        showAddress(state);
    }
}

function showAddress(state: PlayersListState): void {
    const address = playersListAddress(state);
    window.history.replaceState(window.history.state, "", address);
    rememberPlayersList(state);
}

function listActions(state: PlayersListState, render: () => void): PlayersListActions {
    function changeList(change: () => void): void {
        change();
        showAddress(state);
        render();
    }
    return {
        selectMode: (mode: GameMode) => {
            if (mode === state.mode) {
                return;
            }
            window.history.pushState(null, "");
            changeList(() => {
                Object.assign(state, playersListInMode(state, mode));
            });
        },
        sortPlayers: (column: PlayerColumn) => {
            changeList(() => {
                state.playersSort = nextPlayersSort(state.playersSort, column);
                state.playersPage = 0;
            });
        },
        toggleBots: () => {
            changeList(() => {
                state.showBots = !state.showBots;
                state.playersPage = 0;
            });
        },
        turnPlayersPage: (page: number) => {
            changeList(() => {
                state.playersPage = page;
            });
        },
    };
}

export function mountPlayersListView(
    host: HTMLElement,
    url: URL,
    sessionLoaded: Promise<Session | null> = fetchSession(),
): MountedView {
    const state = createPlayersListState(url);
    let disposed = false;
    const actions = listActions(state, render);
    function render(): void {
        renderPlayersList(host, state, actions);
    }

    showAddress(state);
    render();
    void loadList(state, sessionLoaded).then(() => {
        if (!disposed) {
            settleLoadedPage(state);
            render();
        }
    });
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
        },
    };
}
