import { isCount, isRecord } from "@/api";
import { isUpcoming, toEpochDate } from "@/tournaments/start";

export interface TournamentRow {
    readonly createdAt: Date;
    readonly finished: number;
    readonly finishedAt: Date | null;
    readonly id: string;
    readonly name: string;
    readonly playing: number;
    readonly startsAt: Date | null;
}

export interface TournamentLists {
    readonly canCreate: boolean;
    readonly nameMaxLength: number;
    readonly others: readonly TournamentRow[];
    readonly own: readonly TournamentRow[];
}

export interface NewTournament {
    readonly name: string;
    readonly startsAt: number | null;
}

export interface TournamentsState {
    creating: boolean;
    createFailed: boolean;
    loadFailed: boolean;
    lists: TournamentLists | null;
}

export function createTournamentsState(): TournamentsState {
    return { createFailed: false, creating: false, lists: null, loadFailed: false };
}

function parseTournamentRow(value: unknown): TournamentRow | null {
    if (
        !isRecord(value) ||
        typeof value.id !== "string" ||
        typeof value.name !== "string" ||
        typeof value.created_at !== "number" ||
        (value.finished_at !== null && typeof value.finished_at !== "number") ||
        (value.starts_at !== null && typeof value.starts_at !== "number") ||
        !isCount(value.playing) ||
        !isCount(value.finished)
    ) {
        console.error("tournament row invalid", value);
        return null;
    }
    return {
        createdAt: new Date(value.created_at * 1000),
        finished: value.finished,
        finishedAt: toEpochDate(value.finished_at),
        id: value.id,
        name: value.name,
        playing: value.playing,
        startsAt: toEpochDate(value.starts_at),
    };
}

function parseTournamentRows(value: unknown): readonly TournamentRow[] | null {
    if (!Array.isArray(value)) {
        return null;
    }
    return value.map(parseTournamentRow).filter((row) => row !== null);
}

export function parseTournamentLists(data: unknown): TournamentLists | null {
    if (!isRecord(data)) {
        return null;
    }
    const { can_create: canCreate, name_max_length: nameMaxLength } = data;
    const own = parseTournamentRows(data.own);
    const others = parseTournamentRows(data.others);
    if (
        typeof canCreate !== "boolean" ||
        typeof nameMaxLength !== "number" ||
        !Number.isInteger(nameMaxLength) ||
        nameMaxLength <= 0 ||
        own === null ||
        others === null
    ) {
        return null;
    }
    return { canCreate, nameMaxLength, others, own };
}

export interface ListedTournament extends TournamentRow {
    readonly isOwn: boolean;
}

export interface TournamentGroups {
    readonly started: readonly ListedTournament[];
    readonly upcoming: readonly ListedTournament[];
}

/** The upcoming tournaments, the soonest first, apart from the others, which keep the viewer's own on top. */
export function groupTournaments({ others, own }: TournamentLists): TournamentGroups {
    const listed = [
        ...own.map((row) => ({ ...row, isOwn: true })),
        ...others.map((row) => ({ ...row, isOwn: false })),
    ];
    const upcoming = listed.filter((row) => isUpcoming(row.startsAt, row.finishedAt));
    return {
        started: listed.filter((row) => !upcoming.includes(row)),
        upcoming: upcoming.toSorted((one, other) => Number(one.startsAt) - Number(other.startsAt)),
    };
}

export function parseCreatedTournamentId(data: unknown): string | null {
    return isRecord(data) && typeof data.tournament_id === "string" && data.tournament_id !== ""
        ? data.tournament_id
        : null;
}

export function tournamentPath(tournamentId: string): string {
    return `/tournaments/${encodeURIComponent(tournamentId)}`;
}
