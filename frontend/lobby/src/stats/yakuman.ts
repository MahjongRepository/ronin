import { type MountedView } from "@ronin/shared/router";

import { apiGet } from "@/api";
import { type GameMode } from "@/game-modes";
import { yakumanListAddress } from "@/stats/state";
import { type ListFilterActions } from "@/stats/ui";
import {
    type YakumanListState,
    createYakumanListState,
    parseYakumanWins,
} from "@/stats/yakuman-state";
import { renderYakumanList } from "@/stats/yakuman-ui";

async function loadWins(state: YakumanListState): Promise<void> {
    const result = await apiGet("/api/lobby/stats/yakuman");
    state.wins = result.ok ? parseYakumanWins(result.data) : null;
    state.loadFailed = state.wins === null;
    if (state.loadFailed) {
        console.error("yakuman wins not loaded", result.ok ? "invalid answer" : result.error);
    }
}

function listActions(state: YakumanListState, render: () => void): ListFilterActions {
    return {
        selectMode: (mode: GameMode) => {
            if (mode === state.mode) {
                return;
            }
            state.mode = mode;
            window.history.pushState(null, "", yakumanListAddress(state));
            render();
        },
        toggleBots: () => {
            state.showBots = !state.showBots;
            window.history.replaceState(window.history.state, "", yakumanListAddress(state));
            render();
        },
    };
}

export function mountYakumanView(host: HTMLElement, url: URL): MountedView {
    const state = createYakumanListState(url);
    const actions = listActions(state, render);
    let disposed = false;
    function render(): void {
        renderYakumanList(host, state, actions);
    }

    render();
    void loadWins(state).then(() => {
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
