import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { type MountedView } from "@ronin/shared/router";

import { apiGet, logFailedRequest } from "@/api";
import { type Session, fetchSession, lastKnownUser } from "@/app/session";
import { type GameLength, type GameMode, type LengthChoice } from "@/game-modes";
import {
    type Opponents,
    type PlayerStatsState,
    type RecentSize,
    createPlayerStatsState,
    parsePlayerStatsCard,
    playerCardAddress,
    shownMode,
} from "@/stats/player-state";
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
        logFailedRequest("player stats not loaded", result);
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
    function showChoice(choice: Partial<PlayerStatsState>): void {
        Object.assign(state, choice);
        if (state.card !== null) {
            window.history.pushState(
                null,
                "",
                playerCardAddress(state.card.username, state.card, state),
            );
        }
        render();
    }
    const actions = {
        selectLength: (length: LengthChoice): void => {
            if (length !== state.length) {
                showChoice({ length });
            }
        },
        selectMode: (mode: GameMode): void => {
            if (state.card !== null && mode !== shownMode(state.card, state.chosenMode)) {
                showChoice({ chosenMode: mode });
            }
        },
        selectOpponents: (opponents: Opponents | null): void => {
            if (opponents !== state.opponents) {
                showChoice({ opponents });
            }
        },
        selectRecentSize: (length: GameLength, size: RecentSize): void => {
            state.recentSizes = { ...state.recentSizes, [length]: size };
            render();
        },
        showAllGames: (): void => {
            showChoice({ length: null, opponents: null });
        },
    };
    function render(): void {
        const showsAchievements = achievementSetting.load().shown;
        renderPlayerStats(host, state, {
            ...actions,
            showsAchievements,
            username: state.card?.username ?? username,
        });
    }
    return render;
}

export function mountPlayerStatsView(
    host: HTMLElement,
    username: string,
    url: URL,
    sessionLoaded: Promise<Session | null> = fetchSession(),
): MountedView {
    const state = createPlayerStatsState(url.searchParams);
    state.viewer = lastKnownUser()?.username ?? null;
    const render = playerStatsRenderer(host, state, username);
    let disposed = false;

    render();
    void loadPage(state, username, sessionLoaded).then(() => {
        if (disposed) {
            return;
        }
        if (state.card !== null && state.card.username !== username) {
            const address = playerCardAddress(state.card.username, state.card, state);
            window.history.replaceState(window.history.state, "", address);
        }
        render();
    });
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
        },
    };
}
