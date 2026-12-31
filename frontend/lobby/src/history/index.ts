import { type MountedView } from "@ronin/shared/router";

import { type ApiResult, apiGet, logFailedRequest } from "@/api";
import { createLogCopy } from "@/history/log-copy";
import {
    type HistoryFilters,
    type HistoryPage,
    type HistoryState,
    appendGamesPage,
    createHistoryState,
    historyFilters,
    historyQuery,
    historyUrl,
    parseGamesPage,
    withGameType,
    withRankedToggled,
    withTournamentsToggled,
} from "@/history/state";
import { type HistoryActions, renderHistory } from "@/history/ui";

export interface HistoryViewDeps {
    readonly navigate: (url: string) => void;
}

function historyApiPath(filters: HistoryFilters, before: string | null): string {
    const query = historyQuery(filters);
    if (before !== null) {
        query.set("before", before);
    }
    const search = query.toString();
    return search === "" ? "/api/lobby/history" : `/api/lobby/history?${search}`;
}

function loadedPage(result: ApiResult, filters: HistoryFilters): HistoryPage | null {
    const page = result.ok ? parseGamesPage(result.data) : null;
    if (page === null) {
        logFailedRequest("history not loaded", result);
        return null;
    }
    return { ...page, filters };
}

function historyFilterActions(
    state: HistoryState,
    navigate: (url: string) => void,
): Omit<HistoryActions, "copyLog" | "loadMore"> {
    return {
        searchPlayer: (player) => {
            navigate(historyUrl({ ...state.filters, player: player.trim(), playerExact: false }));
        },
        selectLength: (length) => {
            navigate(historyUrl({ ...state.filters, length }));
        },
        selectMode: (mode) => {
            navigate(historyUrl(withGameType(state.filters, mode?.gameType ?? null)));
        },
        toggleRanked: () => {
            navigate(historyUrl(withRankedToggled(state.filters)));
        },
        toggleTournament: () => {
            navigate(historyUrl(withTournamentsToggled(state.filters)));
        },
    };
}

export function mountHistoryView(host: HTMLElement, url: URL, deps: HistoryViewDeps): MountedView {
    const state = createHistoryState(historyFilters(url));
    const logCopy = createLogCopy((status) => {
        state.copyStatus = status;
        render();
    });
    const actions: HistoryActions = {
        ...historyFilterActions(state, deps.navigate),
        copyLog: logCopy.copy,
        loadMore: () => void loadMore(),
    };
    let disposed = false;
    let firstPageRequest = 0;

    function render(): void {
        renderHistory(host, state, actions);
    }

    async function loadFirstPage(): Promise<void> {
        firstPageRequest += 1;
        const request = firstPageRequest;
        const result = await apiGet(historyApiPath(state.filters, null));
        if (disposed || request !== firstPageRequest) {
            return;
        }
        state.page = loadedPage(result, state.filters);
        state.loadFailed = state.page === null;
        state.updating = false;
        state.fadingEmpty = null;
        render();
    }

    function update(address: URL): void {
        const filters = historyFilters(address);
        if (!state.loadFailed && historyUrl(filters) === historyUrl(state.filters)) {
            return;
        }
        if (state.page !== null) {
            state.fadingEmpty = state.page.games.length === 0 ? state.page : null;
        }
        state.filters = filters;
        state.updating = (state.page?.games.length ?? 0) > 0;
        if (!state.updating) {
            state.page = null;
        }
        state.loadFailed = false;
        state.moreGames = "idle";
        render();
        void loadFirstPage();
    }

    function showMorePage(current: HistoryPage, next: HistoryPage | null): void {
        state.page =
            next === null
                ? current
                : { ...appendGamesPage(current, next), filters: current.filters };
        state.moreGames = next === null ? "failed" : "idle";
        render();
    }

    async function loadMore(): Promise<void> {
        const current = state.page;
        if (current?.nextBefore == null || state.moreGames === "loading") {
            return;
        }
        state.moreGames = "loading";
        render();
        const request = firstPageRequest;
        const result = await apiGet(historyApiPath(state.filters, current.nextBefore));
        if (!disposed && request === firstPageRequest) {
            showMorePage(current, loadedPage(result, state.filters));
        }
    }

    render();
    void loadFirstPage();
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
            logCopy.dispose();
        },
        update,
    };
}
