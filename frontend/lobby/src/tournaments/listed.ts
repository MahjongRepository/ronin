import { type TournamentLists } from "@/tournaments/state";

export interface KnownTournament {
    readonly finishedAt: Date | null;
    readonly isOwn: boolean;
    readonly name: string;
    readonly startsAt: Date | null;
}

const known = new Map<string, KnownTournament>();

/** Keep what the tournaments list showed, so a tournament opened from it draws its own name and layout at once. */
export function rememberListedTournaments({ others, own }: TournamentLists): void {
    for (const { finishedAt, id, name, startsAt } of own) {
        known.set(id, { finishedAt, isOwn: true, name, startsAt });
    }
    for (const { finishedAt, id, name, startsAt } of others) {
        known.set(id, { finishedAt, isOwn: false, name, startsAt });
    }
}

export function knownTournament(tournamentId: string): KnownTournament | null {
    return known.get(tournamentId) ?? null;
}
