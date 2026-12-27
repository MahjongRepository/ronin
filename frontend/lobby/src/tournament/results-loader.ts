import { apiGet } from "@/api";
import { type LatestLoader, createLatestLoader } from "@/tournament/latest-loader";
import { type PlayerResult, parseResults } from "@/tournament/results";
import { type TournamentState } from "@/tournament/state";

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
): LatestLoader {
    return createLatestLoader(
        () => fetchResults(tournamentId),
        (players) => {
            state.results = {
                ...state.results,
                loadFailed: players === null,
                players: players ?? state.results.players,
            };
            render();
        },
    );
}
