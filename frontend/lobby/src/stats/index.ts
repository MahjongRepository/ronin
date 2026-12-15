import { type MountedView } from "@ronin/shared/router";

import { apiGet } from "@/api";
import { fetchSession } from "@/app/session";
import {
    type StatsCategory,
    type StatsState,
    type StatsTab,
    createStatsState,
    parseStats,
    statsTab,
} from "@/stats/state";
import { renderStats } from "@/stats/ui";

async function loadCategories(): Promise<readonly StatsCategory[] | null> {
    const result = await apiGet("/api/lobby/stats");
    const categories = result.ok ? parseStats(result.data) : null;
    if (categories === null) {
        console.error("stats not loaded", result.ok ? "invalid answer" : result.error);
    }
    return categories;
}

async function loadPage(state: StatsState, isDisposed: () => boolean): Promise<void> {
    const session = await fetchSession();
    const user = session?.user ?? null;
    if (isDisposed() || user === null) {
        state.loadFailed = session === null;
        return;
    }
    state.guest = user.isGuest;
    if (user.isGuest) {
        return;
    }
    state.categories = await loadCategories();
    state.loadFailed = state.categories === null;
}

function showTabInUrl(tab: StatsTab): void {
    const url = new URL(window.location.href);
    if (tab === "overview") {
        url.searchParams.delete("tab");
    } else {
        url.searchParams.set("tab", tab);
    }
    window.history.replaceState(window.history.state, "", url);
}

export function mountStatsView(host: HTMLElement, url: URL): MountedView {
    const state = createStatsState(statsTab(url.searchParams.get("tab")));
    let disposed = false;
    function isDisposed(): boolean {
        return disposed;
    }

    function selectTab(tab: StatsTab): void {
        state.tab = tab;
        showTabInUrl(tab);
        render();
    }

    function render(): void {
        renderStats(host, state, selectTab);
    }

    render();
    void loadPage(state, isDisposed).then(() => {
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
