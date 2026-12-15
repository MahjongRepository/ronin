import { type MountedView } from "@ronin/shared/router";

import { apiGet } from "@/api";
import { fetchSession } from "@/app/session";
import { rememberPlayersList } from "@/stats/list-address";
import {
    type PlayerColumn,
    type PlayersListState,
    createPlayersListState,
    nextPlayersSort,
    parsePlayers,
    playersListAddress,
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

async function loadList(state: PlayersListState, isDisposed: () => boolean): Promise<void> {
    const session = await fetchSession();
    if (isDisposed()) {
        return;
    }
    const user = session?.user ?? null;
    state.loadFailed = session === null;
    state.guest = user?.isGuest ?? false;
    if (user === null || user.isGuest) {
        return;
    }
    state.username = user.username;
    await loadPlayers(state);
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
    rememberPlayersList(address);
}

function listActions(state: PlayersListState, render: () => void): PlayersListActions {
    function changeList(change: () => void): void {
        change();
        showAddress(state);
        render();
    }
    return {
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

export function mountPlayersListView(host: HTMLElement, url: URL): MountedView {
    const state = createPlayersListState(url);
    let disposed = false;
    const actions = listActions(state, render);
    function render(): void {
        renderPlayersList(host, state, actions);
    }

    showAddress(state);
    render();
    void loadList(state, () => disposed).then(() => {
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
