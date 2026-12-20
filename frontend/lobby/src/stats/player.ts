import { type MountedView } from "@ronin/shared/router";

import { apiGet } from "@/api";
import { fetchSession } from "@/app/session";
import { type GameMode } from "@/game-modes";
import {
    type PlayerStatsState,
    createPlayerStatsState,
    gameModeParam,
    parsePlayerStatsCard,
    playerStatsPath,
} from "@/stats/state";
import { renderPlayerStats } from "@/stats/ui";

const PLAYER_NOT_FOUND = "player_not_found";

function keepLoadError(state: PlayerStatsState, error: string): void {
    state.notFound = error === PLAYER_NOT_FOUND;
    state.loadFailed = !state.notFound;
    if (state.loadFailed) {
        console.error("player stats not loaded", error);
    }
}

async function loadCard(state: PlayerStatsState, username: string): Promise<void> {
    const result = await apiGet(`/api/lobby/stats/players/${encodeURIComponent(username)}`);
    if (!result.ok) {
        keepLoadError(state, result.error);
        return;
    }
    state.card = parsePlayerStatsCard(result.data);
    state.loadFailed = state.card === null;
    if (state.loadFailed) {
        console.error("player stats not loaded", "invalid answer");
    }
}

async function loadPage(state: PlayerStatsState, username: string): Promise<void> {
    const [session] = await Promise.all([fetchSession(), loadCard(state, username)]);
    state.viewer = session?.user?.username ?? null;
}

export function playerStatsRenderer(
    host: HTMLElement,
    state: PlayerStatsState,
    username: string,
): () => void {
    function selectMode(mode: GameMode): void {
        state.chosenMode = mode;
        window.history.replaceState(window.history.state, "", playerStatsPath(username, mode));
        render();
    }
    function render(): void {
        renderPlayerStats(host, state, username, selectMode);
    }
    return render;
}

export function mountPlayerStatsView(host: HTMLElement, username: string, url: URL): MountedView {
    const state = createPlayerStatsState(gameModeParam(url.searchParams));
    const render = playerStatsRenderer(host, state, username);
    let disposed = false;

    render();
    void loadPage(state, username).then(() => {
        if (!disposed) {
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
