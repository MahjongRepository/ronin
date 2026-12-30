import { apiGet, apiPost, logFailedRequest } from "@/api";
import { rememberTournamentName } from "@/tournaments/known-names";
import {
    type NewTournament,
    type TournamentsState,
    parseCreatedTournamentId,
    parseTournamentLists,
    tournamentPath,
} from "@/tournaments/state";

export interface TournamentsViewContext {
    readonly isDisposed: () => boolean;
    readonly navigate: (url: string) => void;
    readonly render: () => void;
}

export async function loadTournaments(
    state: TournamentsState,
    context: TournamentsViewContext,
): Promise<void> {
    const result = await apiGet("/api/lobby/tournaments");
    if (context.isDisposed()) {
        return;
    }
    const lists = result.ok ? parseTournamentLists(result.data) : null;
    if (lists === null) {
        logFailedRequest("tournaments not loaded", result);
        state.loadFailed = true;
    } else {
        state.lists = lists;
        for (const { id, name } of [...lists.own, ...lists.others]) {
            rememberTournamentName(id, name);
        }
    }
    context.render();
}

async function postNewTournament({ name, startsAt }: NewTournament): Promise<string | null> {
    const result = await apiPost("/api/lobby/tournaments", { name, starts_at: startsAt });
    const tournamentId = result.ok ? parseCreatedTournamentId(result.data) : null;
    if (tournamentId === null) {
        logFailedRequest("tournament not created", result);
    }
    return tournamentId;
}

function enterCreatedTournament(
    state: TournamentsState,
    context: TournamentsViewContext,
    tournamentId: string | null,
): void {
    state.creating = false;
    if (tournamentId === null) {
        state.createFailed = true;
        context.render();
        return;
    }
    context.navigate(tournamentPath(tournamentId));
}

export async function createTournament(
    state: TournamentsState,
    context: TournamentsViewContext,
    tournament: NewTournament,
): Promise<void> {
    if (state.creating) {
        return;
    }
    state.creating = true;
    state.createFailed = false;
    context.render();
    const tournamentId = await postNewTournament(tournament);
    if (!context.isDisposed()) {
        enterCreatedTournament(state, context, tournamentId);
    }
}
