const names = new Map<string, string>();

/** Keep the names the tournaments list showed, so a tournament opened from it says its name at once. */
export function rememberTournamentName(tournamentId: string, name: string): void {
    names.set(tournamentId, name);
}

export function knownTournamentName(tournamentId: string): string | null {
    return names.get(tournamentId) ?? null;
}
