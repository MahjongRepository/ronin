import { type MountedView } from "@ronin/shared/router";

import { trackCardHeights } from "@/achievements/card-heights";
import {
    type AchievementsState,
    categoryOf,
    createAchievementsState,
    newIds,
    parseAchievements,
} from "@/achievements/state";
import { renderAchievements } from "@/achievements/ui";
import { type ApiResult, apiGet, apiPost, isRecord } from "@/api";
import { lastKnownUser, shareNewAchievements } from "@/app/session";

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
    if (!result.ok) {
        console.error("achievements not marked as seen", result.error);
        return;
    }
    const hasNew = isRecord(result.data) ? result.data.has_new_achievements : null;
    if (typeof hasNew !== "boolean") {
        console.error("achievements marked as seen", "invalid answer");
        return;
    }
    await shareNewAchievements(hasNew);
}

function isKnownToBeAnothers(username: string | null): boolean {
    const viewer = lastKnownUser();
    return (
        username !== null &&
        viewer !== null &&
        username.toLowerCase() !== viewer.username.toLowerCase()
    );
}

export function mountAchievementsView(
    host: HTMLElement,
    sessionLoaded: Promise<unknown>,
    url: URL,
    username: string | null,
): MountedView {
    const state = createAchievementsState(url, username);
    const cardHeights = trackCardHeights(host);
    let disposed = false;
    function render(): void {
        renderAchievements(host, state);
    }

    async function load(): Promise<void> {
        if (!isKnownToBeAnothers(username)) {
            await sessionLoaded;
        }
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
        rerender: () => {
            cardHeights.release();
            render();
        },
        unmount: () => {
            disposed = true;
            cardHeights.stop();
        },
        update: (next) => {
            const category = categoryOf(next);
            if (category !== state.category) {
                cardHeights.release();
                state.category = category;
            }
            if (state.isFailed) {
                state.isFailed = false;
                void load();
            }
            render();
        },
    };
}
