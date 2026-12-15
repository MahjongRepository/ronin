import { type MountedView } from "@ronin/shared/router";

import { apiGet } from "@/api";
import { fetchSession } from "@/app/session";
import { type PlayerStatsState, createPlayerStatsState, parsePlayerStatsCard } from "@/stats/state";
import { renderPlayerStats } from "@/stats/ui";

const GUEST_ACCOUNT = "guest_account";
const PLAYER_NOT_FOUND = "player_not_found";

function keepLoadError(state: PlayerStatsState, error: string): void {
    state.guest = error === GUEST_ACCOUNT;
    state.notFound = error === PLAYER_NOT_FOUND;
    state.loadFailed = !state.guest && !state.notFound;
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

export function mountPlayerStatsView(host: HTMLElement, username: string): MountedView {
    const state = createPlayerStatsState();
    let disposed = false;
    function render(): void {
        renderPlayerStats(host, state, username);
    }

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
