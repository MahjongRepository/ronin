import { type MountedView } from "@ronin/shared/router";

import {
    type AchievementsState,
    categoryOf,
    createAchievementsState,
    newIds,
    parseAchievements,
} from "@/achievements/state";
import { renderAchievements } from "@/achievements/ui";
import { type ApiResult, apiGet, apiPost } from "@/api";
import { fetchSession } from "@/app/session";

const PLAYER_NOT_FOUND = "player_not_found";

function achievementsApi(username: string | null): string {
    return username === null
        ? "/api/lobby/achievements"
        : `/api/lobby/stats/players/${encodeURIComponent(username)}/achievements`;
}

function applyAnswer(state: AchievementsState, result: ApiResult): void {
    state.achievements = result.ok ? parseAchievements(result.data) : null;
    state.isNotFound = !result.ok && result.error === PLAYER_NOT_FOUND;
    if (state.achievements === null && !state.isNotFound) {
        state.isFailed = true;
        console.error("achievements not loaded", result.ok ? "invalid answer" : result.error);
    }
}

async function markSeen(ids: readonly number[]): Promise<void> {
    const result = await apiPost("/api/lobby/achievements/seen", { ids });
    if (result.ok) {
        await fetchSession();
    } else {
        console.error("achievements not marked as seen", result.error);
    }
}

export function mountAchievementsView(
    host: HTMLElement,
    sessionLoaded: Promise<unknown>,
    url: URL,
    username: string | null,
): MountedView {
    const state = createAchievementsState(url, username);
    let disposed = false;
    function render(): void {
        renderAchievements(host, state);
    }

    async function load(): Promise<void> {
        await sessionLoaded;
        if (disposed) {
            return;
        }
        const result = await apiGet(achievementsApi(username));
        if (disposed) {
            return;
        }
        applyAnswer(state, result);
        render();
        const ids = state.achievements === null ? [] : newIds(state.achievements);
        if (ids.length > 0) {
            await markSeen(ids);
        }
    }

    render();
    void load();
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
        },
        update: (next) => {
            state.category = categoryOf(next);
            render();
        },
    };
}
