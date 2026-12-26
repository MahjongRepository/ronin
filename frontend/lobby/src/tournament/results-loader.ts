import { apiGet } from "@/api";
import { parseResults } from "@/tournament/results";
import { type TournamentState } from "@/tournament/state";

export interface ResultsLoader {
    readonly dispose: () => void;
    readonly refresh: () => void;
}

export function createResultsLoader(
    state: TournamentState,
    tournamentId: string,
    render: () => void,
): ResultsLoader {
    const path = `/api/lobby/tournaments/${encodeURIComponent(tournamentId)}/results`;
    let disposed = false;
    let isLoading = false;
    let isStale = false;

    async function load(): Promise<void> {
        isStale = false;
        const result = await apiGet(path);
        if (disposed) {
            return;
        }
        if (isStale) {
            await load();
            return;
        }
        const players = result.ok ? parseResults(result.data) : null;
        if (players === null) {
            console.error(
                "tournament results not loaded",
                result.ok ? "invalid answer" : result.error,
            );
        }
        isLoading = false;
        state.results = {
            ...state.results,
            loadFailed: players === null,
            players: players ?? state.results.players,
        };
        render();
    }

    return {
        dispose: () => {
            disposed = true;
        },
        refresh: () => {
            isStale = true;
            if (!isLoading) {
                isLoading = true;
                void load();
            }
        },
    };
}
