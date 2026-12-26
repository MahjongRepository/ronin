import { apiGet } from "@/api";
import { type PlayerResult, parseResults } from "@/tournament/results";
import { type TournamentState } from "@/tournament/state";

export interface ResultsLoader {
    readonly dispose: () => void;
    readonly refresh: () => void;
}

export async function fetchResults(tournamentId: string): Promise<readonly PlayerResult[] | null> {
    const result = await apiGet(
        `/api/lobby/tournaments/${encodeURIComponent(tournamentId)}/results`,
    );
    const players = result.ok ? parseResults(result.data) : null;
    if (players === null) {
        console.error("tournament results not loaded", result.ok ? "invalid answer" : result.error);
    }
    return players;
}

export function createResultsLoader(
    state: TournamentState,
    tournamentId: string,
    render: () => void,
): ResultsLoader {
    let disposed = false;
    let isLoading = false;
    let isStale = false;

    async function load(): Promise<void> {
        isStale = false;
        const players = await fetchResults(tournamentId);
        if (disposed) {
            return;
        }
        if (isStale) {
            await load();
            return;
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
