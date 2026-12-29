import { isCount, isRecord } from "@/api";
import { FOUR_PLAYER, GAME_MODES, type GameMode } from "@/game-modes";
import { type Medals, parseMedals } from "@/medals";
import {
    type StatsCategory,
    type StatsTotals,
    gameModeParam,
    isOfKnownType,
    parseCategory,
    parseTotals,
    playerStatsPath,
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

export function sliceOf(
    category: PlayerCategory,
    opponents: Opponents | null,
): StatsSlice | undefined {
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

export interface PlayerStatsCard {
    readonly categories: readonly PlayerCategory[];
    readonly isBot: boolean;
    readonly medals: Medals;
    readonly username: string;
}

export interface PlayerStatsState {
    card: PlayerStatsCard | null;
    chosenMode: GameMode | null;
    loadFailed: boolean;
    notFound: boolean;
    opponents: Opponents | null;
    recentSize: RecentSize;
    viewer: string | null;
}

export function createPlayerStatsState(
    params: URLSearchParams = new URLSearchParams(),
): PlayerStatsState {
    return {
        card: null,
        chosenMode: gameModeParam(params),
        loadFailed: false,
        notFound: false,
        opponents: opponentsParam(params),
        recentSize: RECENT_SIZES[0],
        viewer: null,
    };
}

export function categoryOfMode(card: PlayerStatsCard, mode: GameMode): PlayerCategory | undefined {
    return card.categories.find((category) => category.gameType === mode.gameType);
}

export function openingMode(card: PlayerStatsCard): GameMode {
    return GAME_MODES.find((mode) => categoryOfMode(card, mode) !== undefined) ?? FOUR_PLAYER;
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
    return categories === null || medals === null
        ? null
        : { categories, isBot: data.is_bot, medals, username: data.username };
}

/** The address of a card as it is shown: its opponents always, its mode only when it was chosen. */
export function playerCardAddress(
    username: string,
    card: PlayerStatsCard,
    { chosenMode, opponents }: Pick<PlayerStatsState, "chosenMode" | "opponents">,
): string {
    const address =
        chosenMode === null
            ? playerStatsPath(username)
            : playerStatsPath(username, chosenMode, openingMode(card));
    if (opponents === null) {
        return address;
    }
    return `${address}${address.includes("?") ? "&" : "?"}${OPPONENTS_PARAM}=${opponents}`;
}
