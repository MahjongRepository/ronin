import { type MountedView } from "@ronin/shared/router";

import { type ApiResult, apiGet } from "@/api";
import { type Session, fetchSession } from "@/app/session";
import {
    type PlayerStatsCard,
    createPlayerStatsState,
    parsePlayerStatsCard,
    playerStatsPath,
} from "@/stats/state";
import { type StatsLandingState, renderPlayerStats, renderStatsLanding } from "@/stats/ui";

export { mountPlayerStatsView } from "@/stats/player";
export { mountPlayersListView } from "@/stats/players-list";

const OWN_STATS_API = "/api/lobby/stats";

function ownCard(viewer: string, result: ApiResult): PlayerStatsCard | null {
    const card = result.ok ? parsePlayerStatsCard(result.data) : null;
    if (card?.username !== viewer) {
        const reason = card === null ? "invalid answer" : "not the session's account";
        console.error("own stats not loaded", result.ok ? reason : result.error);
        return null;
    }
    return card;
}

/** The viewer's own stats, loaded together with the session and shown at their canonical address without a remount. */
export function mountStatsView(host: HTMLElement): MountedView {
    const landing: StatsLandingState = { guest: false, loadFailed: false };
    let own: PlayerStatsCard | null = null;
    let disposed = false;
    function render(): void {
        if (own === null) {
            renderStatsLanding(host, landing);
            return;
        }
        const state = { ...createPlayerStatsState(), card: own, viewer: own.username };
        renderPlayerStats(host, state, own.username);
    }

    function settle(session: Session | null, result: ApiResult): void {
        const user = session?.user ?? null;
        if (user === null || user.isGuest) {
            landing.loadFailed = session === null;
            landing.guest = user?.isGuest ?? false;
            render();
            return;
        }
        own = ownCard(user.username, result);
        landing.loadFailed = own === null;
        if (own !== null) {
            window.history.replaceState(window.history.state, "", playerStatsPath(own.username));
        }
        render();
    }

    render();
    void Promise.all([fetchSession(), apiGet(OWN_STATS_API)]).then(([session, result]) => {
        if (!disposed) {
            settle(session, result);
        }
    });
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
        },
    };
}
