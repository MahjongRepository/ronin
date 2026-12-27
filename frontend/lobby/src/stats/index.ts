import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { type MountedView } from "@ronin/shared/router";

import { type ApiResult, apiGet } from "@/api";
import { type Session, fetchSession } from "@/app/session";
import { playerStatsRenderer } from "@/stats/player";
import {
    type PlayerStatsCard,
    createPlayerStatsState,
    gameModeParam,
    openingMode,
    parsePlayerStatsCard,
    playerStatsPath,
} from "@/stats/state";
import { type StatsLandingState, renderStatsLanding } from "@/stats/ui";

export { mountPlayerStatsView } from "@/stats/player";
export { mountPlayersListView } from "@/stats/players-list";
export { mountYakumanView } from "@/stats/yakuman";

const OWN_STATS_API = "/api/lobby/stats";

const achievementSetting = achievementSettingStore();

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
export function mountStatsView(
    host: HTMLElement,
    url: URL,
    sessionLoaded: Promise<Session | null> = fetchSession(),
): MountedView {
    const landing: StatsLandingState = { guest: false, loadFailed: false };
    let renderOwn: (() => void) | null = null;
    let disposed = false;
    function render(): void {
        if (renderOwn === null) {
            renderStatsLanding(host, landing, achievementSetting.load().shown);
            return;
        }
        renderOwn();
    }

    function settle(session: Session | null, result: ApiResult): void {
        const user = session?.user ?? null;
        if (user === null || user.isGuest) {
            landing.loadFailed = session === null;
            landing.guest = user?.isGuest ?? false;
            render();
            return;
        }
        const card = ownCard(user.username, result);
        landing.loadFailed = card === null;
        if (card !== null) {
            const chosen = gameModeParam(url.searchParams);
            const address =
                chosen === null
                    ? playerStatsPath(card.username)
                    : playerStatsPath(card.username, chosen, openingMode(card));
            window.history.replaceState(window.history.state, "", address);
            const state = { ...createPlayerStatsState(chosen), card, viewer: card.username };
            renderOwn = playerStatsRenderer(host, state, card.username);
        }
        render();
    }

    render();
    void Promise.all([sessionLoaded, apiGet(OWN_STATS_API)]).then(([session, result]) => {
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
