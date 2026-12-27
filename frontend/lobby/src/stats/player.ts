import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { type MountedView } from "@ronin/shared/router";

import { apiGet } from "@/api";
import { type Session, fetchSession, lastKnownUser } from "@/app/session";
import { type GameMode } from "@/game-modes";
import {
    type PlayerStatsState,
    createPlayerStatsState,
    gameModeParam,
    openingMode,
    parsePlayerStatsCard,
    playerStatsPath,
    shownMode,
} from "@/stats/state";
import { renderPlayerStats } from "@/stats/ui";

const PLAYER_NOT_FOUND = "player_not_found";

const achievementSetting = achievementSettingStore();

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

async function loadPage(
    state: PlayerStatsState,
    username: string,
    sessionLoaded: Promise<Session | null>,
): Promise<void> {
    const [session] = await Promise.all([sessionLoaded, loadCard(state, username)]);
    state.viewer = session?.user?.username ?? null;
}

export function playerStatsRenderer(
    host: HTMLElement,
    state: PlayerStatsState,
    username: string,
): () => void {
    function selectMode(mode: GameMode): void {
        if (state.card === null || mode === shownMode(state.card, state.chosenMode)) {
            return;
        }
        state.chosenMode = mode;
        const address = playerStatsPath(username, mode, openingMode(state.card));
        window.history.pushState(null, "", address);
        render();
    }
    function render(): void {
        const showsAchievements = achievementSetting.load().shown;
        renderPlayerStats(host, state, { selectMode, showsAchievements, username });
    }
    return render;
}

export function mountPlayerStatsView(
    host: HTMLElement,
    username: string,
    url: URL,
    sessionLoaded: Promise<Session | null> = fetchSession(),
): MountedView {
    const state = createPlayerStatsState(gameModeParam(url.searchParams));
    state.viewer = lastKnownUser()?.username ?? null;
    const render = playerStatsRenderer(host, state, username);
    let disposed = false;

    render();
    void loadPage(state, username, sessionLoaded).then(() => {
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
