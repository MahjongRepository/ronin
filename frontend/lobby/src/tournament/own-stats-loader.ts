import { apiGet, logFailedRequest } from "@/api";
import { type LatestLoader, createLatestLoader } from "@/tournament/latest-loader";
import { readOwnStats } from "@/tournament/own-stats";
import { type TournamentState } from "@/tournament/state";

export function createOwnStatsLoader(
    state: TournamentState,
    tournamentId: string,
    render: () => void,
): LatestLoader {
    return createLatestLoader(
        () => apiGet(`/api/lobby/tournaments/${encodeURIComponent(tournamentId)}/stats`),
        (result) => {
            const answer = readOwnStats(result);
            if (answer === null) {
                logFailedRequest("tournament stats not loaded", result);
            }
            state.ownStats = {
                answer: answer ?? state.ownStats.answer,
                loadFailed: answer === null,
            };
            render();
        },
    );
}
