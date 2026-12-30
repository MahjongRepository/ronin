import { type TournamentLists } from "@/tournaments/state";

export interface KnownTournament {
    readonly finishedAt: Date | null;
    readonly isOwn: boolean;
    readonly name: string;
}

const known = new Map<string, KnownTournament>();

/** Keep what the tournaments list showed, so a tournament opened from it draws its own name and layout at once. */
export function rememberListedTournaments({ others, own }: TournamentLists): void {
    for (const { finishedAt, id, name } of own) {
        known.set(id, { finishedAt, isOwn: true, name });
    }
    for (const { finishedAt, id, name } of others) {
        known.set(id, { finishedAt, isOwn: false, name });
    }
}

export function knownTournament(tournamentId: string): KnownTournament | null {
    return known.get(tournamentId) ?? null;
}
