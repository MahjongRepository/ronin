import { isCount, isRecord } from "@/api";
import { type ColumnSort, nextColumnSort } from "@/column-sort";
import { finalScorePoints } from "@/history/state";

export interface PlayerResult {
    readonly finalScore: number;
    readonly games: number;
    readonly isBot: boolean;
    readonly isViewer: boolean;
    readonly name: string;
    readonly place: number;
    readonly score: number;
}

export type ResultsColumn = "finalScore" | "games" | "name" | "place" | "score";

export interface ResultsSort {
    readonly main: ColumnSort<ResultsColumn>;
    readonly tieBreak?: ColumnSort<ResultsColumn>;
}

export interface TournamentResults {
    readonly loadFailed: boolean;
    readonly players: readonly PlayerResult[] | null;
    readonly sort: ResultsSort;
}

const LOW_FIRST_COLUMNS: ReadonlySet<ResultsColumn> = new Set(["name", "place"]);

export const NO_RESULTS: TournamentResults = {
    loadFailed: false,
    players: null,
    sort: { main: { column: "place", descending: false } },
};

export function nextResultsSort(sort: ResultsSort, column: ResultsColumn): ResultsSort {
    const main = nextColumnSort(sort.main, column, LOW_FIRST_COLUMNS);
    if (sort.main.column !== column) {
        return { main, tieBreak: sort.main };
    }
    const isReversed = sort.main.descending === LOW_FIRST_COLUMNS.has(column);
    return isReversed ? NO_RESULTS.sort : { ...sort, main };
}

function compareBy(
    { column, descending }: ColumnSort<ResultsColumn>,
    left: PlayerResult,
    right: PlayerResult,
): number {
    const ascending =
        column === "name" ? left.name.localeCompare(right.name) : left[column] - right[column];
    return descending ? -ascending : ascending;
}

export function sortedResults(
    players: readonly PlayerResult[],
    { main, tieBreak }: ResultsSort,
): readonly PlayerResult[] {
    return players.toSorted(
        (left, right) =>
            compareBy(main, left, right) ||
            (tieBreak === undefined ? 0 : compareBy(tieBreak, left, right)) ||
            left.place - right.place ||
            left.name.localeCompare(right.name),
    );
}

function parsePlayerResult(data: unknown): PlayerResult | null {
    if (!isRecord(data)) {
        return null;
    }
    const {
        final_score: tenths,
        games,
        is_bot: isBot,
        is_viewer: isViewer,
        name,
        place,
        score,
    } = data;
    if (
        typeof name !== "string" ||
        typeof isBot !== "boolean" ||
        typeof isViewer !== "boolean" ||
        !isCount(games) ||
        !isCount(place) ||
        typeof score !== "number" ||
        typeof tenths !== "number"
    ) {
        return null;
    }
    return { finalScore: finalScorePoints(tenths), games, isBot, isViewer, name, place, score };
}

export function parseResults(data: unknown): readonly PlayerResult[] | null {
    if (!isRecord(data) || !Array.isArray(data.results)) {
        return null;
    }
    const players = data.results
        .map(parsePlayerResult)
        .filter((player): player is PlayerResult => player !== null);
    return players.length === data.results.length ? players : null;
}
