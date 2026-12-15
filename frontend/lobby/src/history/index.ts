import { type MountedView } from "@ronin/shared/router";

import { type ApiResult, apiGet } from "@/api";
import {
    type HistoryFilters,
    type HistoryPage,
    appendHistoryPage,
    createHistoryState,
    historyFilters,
    historyQuery,
    historyUrl,
    isHistoryGameType,
    parseHistory,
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

function loadedPage(result: ApiResult): HistoryPage | null {
    const page = result.ok ? parseHistory(result.data) : null;
    if (page === null) {
        console.error("history not loaded", result.ok ? "invalid answer" : result.error);
    }
    return page;
}

function historyFilterActions(
    filters: HistoryFilters,
    navigate: (url: string) => void,
): Omit<HistoryActions, "loadMore"> {
    return {
        searchPlayer: (player) => {
            navigate(historyUrl({ ...filters, player: player.trim(), playerExact: false }));
        },
        selectGameType: (gameType) => {
            navigate(
                historyUrl({ ...filters, gameType: isHistoryGameType(gameType) ? gameType : null }),
            );
        },
        toggleTournament: () => {
            navigate(historyUrl({ ...filters, tournamentOnly: !filters.tournamentOnly }));
        },
    };
}

export function mountHistoryView(host: HTMLElement, url: URL, deps: HistoryViewDeps): MountedView {
    const state = createHistoryState(historyFilters(url));
    const filterActions = historyFilterActions(state.filters, deps.navigate);
    let disposed = false;

    function render(): void {
        renderHistory(host, state, { loadMore, ...filterActions });
    }

    async function loadFirstPage(): Promise<void> {
        const result = await apiGet(historyApiPath(state.filters, null));
        if (disposed) {
            return;
        }
        state.page = loadedPage(result);
        state.loadFailed = state.page === null;
        render();
    }

    function showMorePage(current: HistoryPage, next: HistoryPage | null): void {
        state.page = next === null ? current : appendHistoryPage(current, next);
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
        const result = await apiGet(historyApiPath(state.filters, current.nextBefore));
        if (!disposed) {
            showMorePage(current, loadedPage(result));
        }
    }

    render();
    void loadFirstPage();
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
        },
    };
}
