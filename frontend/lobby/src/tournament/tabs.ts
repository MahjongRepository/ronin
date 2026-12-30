export const TOURNAMENT_TABS = ["tournament", "results", "stats", "settings"] as const;

export type TournamentTab = (typeof TOURNAMENT_TABS)[number];
