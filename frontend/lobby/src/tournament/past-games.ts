import { type ApiResult, apiGet } from "@/api";
import { type GamesPage, type HistoryGame, appendGamesPage, parseGamesPage } from "@/history/state";
import { type TournamentState } from "@/tournament/state";

export interface PastGames {
    readonly dispose: () => void;
    readonly loadMore: () => void;
    readonly refresh: () => Promise<void>;
}

function pastGamesPath(tournamentId: string, before: string | null): string {
    const query = new URLSearchParams({ scope: "all", tournament_id: tournamentId });
    if (before !== null) {
        query.set("before", before);
    }
    return `/api/lobby/history?${query}`;
}

function withoutTournamentLink(game: HistoryGame): HistoryGame {
    return { ...game, tournament: null };
}

function readPastGames(result: ApiResult): GamesPage | null {
    const page = result.ok ? parseGamesPage(result.data) : null;
    if (page === null) {
        console.error("tournament games not loaded", result.ok ? "invalid answer" : result.error);
        return null;
    }
    return { ...page, games: page.games.map(withoutTournamentLink) };
}

async function fetchPastGames(
    tournamentId: string,
    loaded: GamesPage | null,
    wantedCount: number,
): Promise<GamesPage | null> {
    const next = readPastGames(
        await apiGet(pastGamesPath(tournamentId, loaded?.nextBefore ?? null)),
    );
    if (next === null) {
        return null;
    }
    const page = loaded === null ? next : appendGamesPage(loaded, next);
    return page.nextBefore === null || page.games.length >= wantedCount
        ? page
        : fetchPastGames(tournamentId, page, wantedCount);
}

/** Loads the tournament's past games into `state`, one request at a time, so a refresh and a further page never overwrite each other. */
export function createPastGames(
    state: TournamentState,
    tournamentId: string,
    render: () => void,
): PastGames {
    const { pastGames } = state;
    let disposed = false;
    let refreshQueued = false;
    let queue = Promise.resolve();

    function enqueue(load: () => Promise<void>): void {
        queue = queue.then(() => (disposed ? undefined : load()));
    }

    async function reload(): Promise<void> {
        refreshQueued = false;
        const page = await fetchPastGames(tournamentId, null, pastGames.page?.games.length ?? 0);
        if (disposed) {
            return;
        }
        pastGames.page = page ?? pastGames.page;
        pastGames.loadFailed = page === null;
        render();
    }

    async function loadOlder(): Promise<void> {
        const shown = pastGames.page;
        const page =
            shown === null || shown.nextBefore === null
                ? shown
                : await fetchPastGames(tournamentId, shown, 0);
        if (disposed) {
            return;
        }
        pastGames.page = page ?? shown;
        pastGames.moreGames = page === null ? "failed" : "idle";
        render();
    }

    return {
        dispose: () => {
            disposed = true;
        },
        loadMore: () => {
            if (pastGames.moreGames === "loading") {
                return;
            }
            pastGames.moreGames = "loading";
            render();
            enqueue(loadOlder);
        },
        refresh: () => {
            if (!refreshQueued) {
                refreshQueued = true;
                enqueue(reload);
            }
            return queue;
        },
    };
}
