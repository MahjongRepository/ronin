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

const GUEST_ACCOUNT = "guest_account";

function applyAnswer(state: AchievementsState, result: ApiResult): void {
    if (!result.ok && result.error === GUEST_ACCOUNT) {
        state.failure = "guest";
        return;
    }
    state.achievements = result.ok ? parseAchievements(result.data) : null;
    if (state.achievements === null) {
        state.failure = "failed";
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
): MountedView {
    const state = createAchievementsState(url);
    let disposed = false;
    function render(): void {
        renderAchievements(host, state);
    }

    async function load(): Promise<void> {
        await sessionLoaded;
        if (disposed) {
            return;
        }
        const result = await apiGet("/api/lobby/achievements");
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
