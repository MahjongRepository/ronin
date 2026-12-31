import { isCount, isRecord } from "@/api";
import {
    FOUR_PLAYER,
    GAME_LENGTHS,
    GAME_MODES,
    type GameLength,
    type GameMode,
    type LengthChoice,
    gameLengthOfType,
    gameModeOfType,
} from "@/game-modes";
import { type RankProgress } from "@/lobby/ranked";
import { type Medals, parseMedals } from "@/medals";
import { readRank } from "@/ranks";
import {
    type StatsCategory,
    type StatsTotals,
    gameLengthParam,
    gameModeParam,
    isChosenType,
    isOfKnownType,
    mergedTotals,
    parseCategory,
    parseTotals,
    playerStatsPath,
    ratio,
} from "@/stats/state";

export const OPPONENTS = ["people", "hard", "medium", "easy", "mixed"] as const;

export type Opponents = (typeof OPPONENTS)[number];

export const RECENT_SIZES = [10, 20, 50] as const;

export type RecentSize = (typeof RECENT_SIZES)[number];

/** The stats of some of a player's games of a type; `recent` is the places of the latest ones, oldest first. */
export interface StatsSlice extends StatsTotals {
    readonly recent: readonly number[];
}

export interface PlayerCategory extends StatsCategory, StatsSlice {
    readonly byOpponents: ReadonlyMap<Opponents, StatsSlice>;
}

const OPPONENTS_PARAM = "opponents";

function opponentsParam(params: URLSearchParams): Opponents | null {
    const asked = params.get(OPPONENTS_PARAM);
    return OPPONENTS.find((opponents) => opponents === asked) ?? null;
}

function sliceOf(category: PlayerCategory, opponents: Opponents | null): StatsSlice | undefined {
    return opponents === null ? category : category.byOpponents.get(opponents);
}

/** The sizes worth a choice: each must show games the smaller one leaves out. */
export function recentSizes(games: number): readonly RecentSize[] {
    return RECENT_SIZES.filter(
        (size) => games > (RECENT_SIZES.findLast((smaller) => smaller < size) ?? 0),
    );
}

function parseRecent(value: unknown): readonly number[] | null {
    return Array.isArray(value) && value.every(isCount) ? value : null;
}

function parseSlice(value: unknown): StatsSlice | null {
    const totals = parseTotals(value);
    const recent = isRecord(value) ? parseRecent(value.recent) : null;
    return totals === null || recent === null ? null : { ...totals, recent };
}

function parseByOpponents(value: unknown): ReadonlyMap<Opponents, StatsSlice> | null {
    if (!isRecord(value)) {
        return null;
    }
    const slices = new Map<Opponents, StatsSlice>();
    for (const opponents of OPPONENTS.filter((known) => value[known] !== undefined)) {
        const slice = parseSlice(value[opponents]);
        if (slice === null) {
            return null;
        }
        slices.set(opponents, slice);
    }
    return slices;
}

function parsePlayerCategory(value: unknown): PlayerCategory | null {
    const category = parseCategory(value);
    const recent = isRecord(value) ? parseRecent(value.recent) : null;
    const byOpponents = isRecord(value) ? parseByOpponents(value.by_opponents) : null;
    return category === null || recent === null || byOpponents === null
        ? null
        : { ...category, byOpponents, recent };
}

function parseCategories(data: unknown): readonly PlayerCategory[] | null {
    if (!isRecord(data) || !Array.isArray(data.categories)) {
        return null;
    }
    const categories = data.categories.filter(isOfKnownType).map(parsePlayerCategory);
    return categories.includes(null) ? null : categories.filter((category) => category !== null);
}

export interface RankedGames {
    readonly avgPlace: number | null;
    readonly games: number;
}

export interface RankedRecord extends RankProgress {
    readonly people: RankedGames;
    readonly seats: number;
    readonly solo: RankedGames;
}

function parseRankedGames(games: unknown, placeSum: unknown): RankedGames | null {
    return isCount(games) && isCount(placeSum) ? { avgPlace: ratio(placeSum, games), games } : null;
}

function parseRankedRecord(value: unknown): RankedRecord | null {
    if (!isRecord(value) || !isCount(value.seats) || !isCount(value.points)) {
        return null;
    }
    const rank = readRank(value.rank);
    const solo = parseRankedGames(value.solo_games, value.solo_place_sum);
    const people = parseRankedGames(value.people_games, value.people_place_sum);
    return rank === null || solo === null || people === null
        ? null
        : {
              neededUnlessHighest: isCount(value.needed) ? value.needed : null,
              people,
              points: value.points,
              rank,
              seats: value.seats,
              solo,
          };
}

function parseRanks(value: unknown): readonly RankedRecord[] | null {
    if (!Array.isArray(value)) {
        return null;
    }
    const ranks = value.map(parseRankedRecord);
    return ranks.includes(null) ? null : ranks.filter((record) => record !== null);
}

export interface PlayerStatsCard {
    readonly categories: readonly PlayerCategory[];
    readonly isBot: boolean;
    readonly medals: Medals;
    readonly ranks: readonly RankedRecord[];
    readonly username: string;
}

export interface PlayerStatsState {
    card: PlayerStatsCard | null;
    chosenMode: GameMode | null;
    length: LengthChoice;
    loadFailed: boolean;
    notFound: boolean;
    opponents: Opponents | null;
    recentSizes: Readonly<Record<GameLength, RecentSize>>;
    viewer: string | null;
}

export function createPlayerStatsState(
    params: URLSearchParams = new URLSearchParams(),
): PlayerStatsState {
    return {
        card: null,
        chosenMode: gameModeParam(params),
        length: gameLengthParam(params),
        loadFailed: false,
        notFound: false,
        opponents: opponentsParam(params),
        recentSizes: { hanchan: RECENT_SIZES[0], tonpusen: RECENT_SIZES[0] },
        viewer: null,
    };
}

export function categoriesOf(
    card: PlayerStatsCard,
    mode: GameMode,
    length: LengthChoice,
): readonly PlayerCategory[] {
    return card.categories.filter(({ gameType }) => isChosenType(gameType, mode, length));
}

export interface RecentOfLength {
    readonly length: GameLength;
    readonly recent: readonly number[];
}

export interface ShownStats {
    readonly recentByLength: readonly RecentOfLength[];
    readonly totals: StatsTotals;
}

export function statsOfOpponents(
    categories: readonly PlayerCategory[],
    opponents: Opponents | null,
): ShownStats | null {
    const slices = GAME_LENGTHS.flatMap((length) =>
        categories
            .filter(({ gameType }) => gameLengthOfType(gameType) === length)
            .map((category) => ({ length, slice: sliceOf(category, opponents) })),
    );
    const known = slices.flatMap(({ length, slice }) =>
        slice === undefined ? [] : [{ length, slice }],
    );
    return known.length === 0
        ? null
        : {
              recentByLength: known.map(({ length, slice }) => ({ length, recent: slice.recent })),
              totals: mergedTotals(known.map(({ slice }) => slice)),
          };
}

export function openingMode(card: PlayerStatsCard): GameMode {
    return (
        GAME_MODES.find((mode) =>
            card.categories.some(({ gameType }) => gameModeOfType(gameType) === mode),
        ) ?? FOUR_PLAYER
    );
}

export function shownMode(card: PlayerStatsCard, chosen: GameMode | null): GameMode {
    return chosen ?? openingMode(card);
}

export function isOwnPage({ card, viewer }: PlayerStatsState, username: string): boolean {
    return viewer === (card?.username ?? username);
}

export function parsePlayerStatsCard(data: unknown): PlayerStatsCard | null {
    if (!isRecord(data) || typeof data.username !== "string" || typeof data.is_bot !== "boolean") {
        return null;
    }
    const categories = parseCategories(data);
    const medals = parseMedals(data.medals);
    const ranks = parseRanks(data.ranks);
    return categories === null || medals === null || ranks === null
        ? null
        : { categories, isBot: data.is_bot, medals, ranks, username: data.username };
}

/** The address of a card as it is shown: its opponents always, its mode only when it was chosen. */
export function playerCardAddress(
    username: string,
    card: PlayerStatsCard,
    {
        chosenMode,
        length,
        opponents,
    }: Pick<PlayerStatsState, "chosenMode" | "length" | "opponents">,
): string {
    const address =
        chosenMode === null
            ? playerStatsPath(username, FOUR_PLAYER, length)
            : playerStatsPath(username, chosenMode, length, openingMode(card));
    if (opponents === null) {
        return address;
    }
    return `${address}${address.includes("?") ? "&" : "?"}${OPPONENTS_PARAM}=${opponents}`;
}
