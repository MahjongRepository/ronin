import { isRecord } from "@/api";
import {
    GAME_MODES,
    type GameMode,
    type LengthChoice,
    gameLengthNamed,
    gameModeOfType,
} from "@/game-modes";
import { type CopyOutcome } from "@/games-history";

/** The history API sends a standing's uma/oka-adjusted final score in whole tenths of a point: 523 for +52.3. */
const FINAL_SCORE_TENTHS = 10;

export function finalScorePoints(tenths: number): number {
    return tenths / FINAL_SCORE_TENTHS;
}

export interface HistoryPlayer {
    /** The uma/oka-adjusted final score in points, to its tenth; null while the game is in progress. */
    readonly finalScore: number | null;
    readonly isViewer: boolean;
    readonly isWinner: boolean;
    readonly name: string;
    /** From 1; tied players share it where the table's rules split ties. */
    readonly place: number;
    readonly score: number | null;
}

export interface HistoryTournament {
    readonly name: string;
    readonly url: string;
}

export interface HistoryGame {
    readonly aiReviewUrl: string;
    readonly durationSeconds: number | null;
    readonly endReason: string;
    readonly gameId: string;
    readonly gameType: string;
    readonly isRanked: boolean;
    readonly isTurbo: boolean;
    readonly numRoundsPlayed: number | null;
    readonly players: readonly HistoryPlayer[];
    readonly startedAt: Date;
    readonly tournament: HistoryTournament | null;
    readonly viewerReplayUrl: string;
    readonly wind: string | null;
}

export interface GamesPage {
    readonly games: readonly HistoryGame[];
    /** The id the next page starts after; null on the last page. */
    readonly nextBefore: string | null;
    readonly scopeTotal: number;
    /** Every game the filters match, on all pages. */
    readonly total: number;
}

export interface HistoryPage extends GamesPage {
    readonly filters: HistoryFilters;
}

export type HistoryScope = "mine" | "all";

export type HistoryGameType = GameMode["gameType"];

export interface HistoryFilters {
    readonly gameType: HistoryGameType | null;
    readonly length: LengthChoice;
    readonly player: string;
    readonly playerExact: boolean;
    readonly rankedOnly: boolean;
    readonly scope: HistoryScope;
    readonly tournamentOnly: boolean;
}

export interface CopyStatus {
    readonly gameId: string;
    readonly outcome: CopyOutcome;
}

export type MoreGamesStatus = "idle" | "loading" | "failed";

export interface GamesListState {
    copyStatus: CopyStatus | null;
    loadFailed: boolean;
    moreGames: MoreGamesStatus;
    page: GamesPage | null;
}

export interface HistoryState extends GamesListState {
    fadingEmpty: HistoryPage | null;
    filters: HistoryFilters;
    page: HistoryPage | null;
    /** The page shown is of the previous filters while the current filters' first page loads. */
    updating: boolean;
}

export function createGamesListState(): GamesListState {
    return { copyStatus: null, loadFailed: false, moreGames: "idle", page: null };
}

export function createHistoryState(filters: HistoryFilters): HistoryState {
    return {
        copyStatus: null,
        fadingEmpty: null,
        filters,
        loadFailed: false,
        moreGames: "idle",
        page: null,
        updating: false,
    };
}

function isHistoryGameType(value: string | null): value is HistoryGameType {
    return GAME_MODES.some((mode) => mode.gameType === value);
}

function hasTournaments(gameType: HistoryGameType | null): boolean {
    return gameModeOfType(gameType)?.hasTournaments ?? true;
}

export function withGameType(
    filters: HistoryFilters,
    gameType: HistoryGameType | null,
): HistoryFilters {
    return {
        ...filters,
        gameType,
        tournamentOnly: filters.tournamentOnly && hasTournaments(gameType),
    };
}

export function withTournamentsToggled(filters: HistoryFilters): HistoryFilters {
    return {
        ...filters,
        gameType:
            filters.tournamentOnly || hasTournaments(filters.gameType) ? filters.gameType : null,
        rankedOnly: false,
        tournamentOnly: !filters.tournamentOnly,
    };
}

export function withRankedToggled(filters: HistoryFilters): HistoryFilters {
    return { ...filters, rankedOnly: !filters.rankedOnly, tournamentOnly: false };
}

/** The filters a history address asks for; a value it cannot read filters nothing, and the scope is the viewer's own games unless it says all. */
export function historyFilters(url: URL): HistoryFilters {
    const type = url.searchParams.get("type");
    const gameType = isHistoryGameType(type) ? type : null;
    const rankedOnly = url.searchParams.get("ranked") === "1";
    return {
        gameType,
        length: gameLengthNamed(url.searchParams.get("length")),
        player: url.searchParams.get("player")?.trim() ?? "",
        playerExact: url.searchParams.get("exact") === "1",
        rankedOnly,
        scope: url.searchParams.get("scope") === "all" ? "all" : "mine",
        tournamentOnly:
            !rankedOnly && url.searchParams.get("tournament") === "1" && hasTournaments(gameType),
    };
}

function setPlayerQuery(query: URLSearchParams, filters: HistoryFilters): void {
    if (filters.player === "") {
        return;
    }
    query.set("player", filters.player);
    if (filters.playerExact) {
        query.set("exact", "1");
    }
}

/** The query that asks for `filters`, the defaults left out, so the history's address and the API's share it. */
export function historyQuery(filters: HistoryFilters): URLSearchParams {
    const query = new URLSearchParams();
    if (filters.scope === "all") {
        query.set("scope", "all");
    }
    if (filters.gameType !== null) {
        query.set("type", filters.gameType);
    }
    if (filters.length !== null) {
        query.set("length", filters.length);
    }
    if (filters.rankedOnly) {
        query.set("ranked", "1");
    }
    if (filters.tournamentOnly) {
        query.set("tournament", "1");
    }
    setPlayerQuery(query, filters);
    return query;
}

export function historyUrl(filters: HistoryFilters): string {
    const query = historyQuery(filters).toString();
    return query === "" ? "/games" : `/games?${query}`;
}

export function hasNarrowingFilters(filters: HistoryFilters): boolean {
    return (
        filters.gameType !== null ||
        filters.length !== null ||
        filters.rankedOnly ||
        filters.tournamentOnly ||
        filters.player !== ""
    );
}

/** The page after `page`: its games appended, the total and the cursor `next`'s. */
export function appendGamesPage(page: GamesPage, next: GamesPage): GamesPage {
    return {
        games: [...page.games, ...next.games],
        nextBefore: next.nextBefore,
        scopeTotal: next.scopeTotal,
        total: next.total,
    };
}

function isNumberOrNull(value: unknown): value is number | null {
    return value === null || typeof value === "number";
}

function isStringOrNull(value: unknown): value is string | null {
    return value === null || typeof value === "string";
}

function parsePlayer(value: unknown): HistoryPlayer | null {
    if (!isRecord(value)) {
        return null;
    }
    const {
        final_score: finalScore,
        is_viewer: isViewer,
        is_winner: isWinner,
        name,
        place,
        score,
    } = value;
    if (
        typeof name !== "string" ||
        typeof place !== "number" ||
        !isNumberOrNull(score) ||
        !isNumberOrNull(finalScore) ||
        typeof isWinner !== "boolean" ||
        typeof isViewer !== "boolean"
    ) {
        return null;
    }
    return {
        finalScore: finalScore === null ? null : finalScorePoints(finalScore),
        isViewer,
        isWinner,
        name,
        place,
        score,
    };
}

export function parseStartedAt(value: unknown): Date | null {
    if (typeof value !== "string") {
        return null;
    }
    const startedAt = new Date(value);
    return Number.isNaN(startedAt.getTime()) ? null : startedAt;
}

function parseTournament(value: unknown): HistoryTournament | null | undefined {
    if (value === null) {
        return null;
    }
    if (!isRecord(value) || typeof value.name !== "string" || typeof value.url !== "string") {
        return undefined;
    }
    return { name: value.name, url: value.url };
}

function parseGame(value: unknown): HistoryGame | null {
    if (!isRecord(value) || !Array.isArray(value.players)) {
        return null;
    }
    const {
        ai_review_url: aiReviewUrl,
        duration_seconds: durationSeconds,
        end_reason: endReason,
        game_id: gameId,
        game_type: gameType,
        num_rounds_played: numRoundsPlayed,
        ranked: isRanked,
        turbo: isTurbo,
        viewer_replay_url: viewerReplayUrl,
        wind,
    } = value;
    const startedAt = parseStartedAt(value.started_at);
    const tournament = parseTournament(value.tournament);
    const players = value.players.map(parsePlayer);
    if (
        startedAt === null ||
        tournament === undefined ||
        typeof endReason !== "string" ||
        typeof gameId !== "string" ||
        typeof gameType !== "string" ||
        typeof isRanked !== "boolean" ||
        typeof isTurbo !== "boolean" ||
        !isStringOrNull(wind) ||
        !isNumberOrNull(numRoundsPlayed) ||
        !isNumberOrNull(durationSeconds) ||
        typeof viewerReplayUrl !== "string" ||
        typeof aiReviewUrl !== "string" ||
        players.includes(null)
    ) {
        return null;
    }
    return {
        aiReviewUrl,
        durationSeconds,
        endReason,
        gameId,
        gameType,
        isRanked,
        isTurbo,
        numRoundsPlayed,
        players: players.filter((player) => player !== null),
        startedAt,
        tournament,
        viewerReplayUrl,
        wind,
    };
}

export function parseGamesPage(data: unknown): GamesPage | null {
    if (!isRecord(data) || !Array.isArray(data.games)) {
        return null;
    }
    const { next_before: nextBefore, scope_total: scopeTotal, total } = data;
    const games = data.games.map(parseGame);
    if (
        games.includes(null) ||
        !isStringOrNull(nextBefore) ||
        typeof scopeTotal !== "number" ||
        typeof total !== "number"
    ) {
        return null;
    }
    return {
        games: games.filter((game) => game !== null),
        nextBefore,
        scopeTotal,
        total,
    };
}
