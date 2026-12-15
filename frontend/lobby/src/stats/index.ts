import { type MountedView, type NavigateOptions } from "@ronin/shared/router";

import { fetchSession } from "@/app/session";
import { createPlayersListState, playerStatsPath, playersListAddress } from "@/stats/state";
import { type StatsLandingState, renderStatsLanding } from "@/stats/ui";

export { mountPlayerStatsView } from "@/stats/player";
export { mountPlayersListView } from "@/stats/players-list";

type Navigate = (url: string, options?: NavigateOptions) => void;

function landingTarget(url: URL, username: string | null): string | null {
    if (url.searchParams.get("tab") === "all") {
        return playersListAddress(createPlayersListState(url));
    }
    return username === null ? null : playerStatsPath(username);
}

export function mountStatsView(host: HTMLElement, url: URL, navigate: Navigate): MountedView {
    const state: StatsLandingState = { guest: false, loadFailed: false };
    let disposed = false;
    function render(): void {
        renderStatsLanding(host, state);
    }

    render();
    void fetchSession().then((session) => {
        if (disposed) {
            return;
        }
        const user = session?.user ?? null;
        const target = landingTarget(url, user === null || user.isGuest ? null : user.username);
        if (target !== null) {
            navigate(target, { replace: true });
            return;
        }
        state.loadFailed = session === null;
        state.guest = user?.isGuest ?? false;
        render();
    });
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
        },
    };
}
