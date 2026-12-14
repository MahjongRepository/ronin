import { isRecord } from "@/api";

const FINAL_SCORE_TENTHS = 10;
const PLACE_COUNT = 4;

export interface YakuCount {
    readonly count: number;
    readonly id: number;
}

export interface StatsCounters {
    readonly called: number;
    readonly dealIns: number;
    readonly finalScoreTenths: number;
    readonly maxDealerRepeats: number;
    readonly negative: number;
    readonly riichi: number;
    readonly rounds: number;
    readonly tobi: number;
    readonly tsumo: number;
    readonly winPoints: number;
    readonly winTurns: number;
    readonly winsDama: number;
    readonly winsOpen: number;
    readonly winsRiichi: number;
}

export interface StatsCategory extends StatsCounters {
    readonly gameType: string;
    readonly places: readonly number[];
    readonly yaku: readonly YakuCount[];
}

export interface StatsFigures {
    readonly avgFinalScore: number | null;
    readonly avgPlace: number | null;
    readonly avgWinPoints: number | null;
    readonly avgWinTurn: number | null;
    readonly callRate: number | null;
    readonly damaShare: number | null;
    readonly dealInRate: number | null;
    readonly games: number;
    readonly maxDealerRepeats: number;
    readonly negativeRate: number | null;
    readonly openShare: number | null;
    readonly placeRates: readonly (number | null)[];
    readonly riichiRate: number | null;
    readonly riichiShare: number | null;
    readonly tobiRate: number | null;
    readonly tsumoRate: number | null;
    readonly winRate: number | null;
    readonly wins: number;
}

export interface StatsState {
    categories: readonly StatsCategory[] | null;
    guest: boolean;
    loadFailed: boolean;
}

export function createStatsState(): StatsState {
    return { categories: null, guest: false, loadFailed: false };
}

function ratio(part: number, whole: number): number | null {
    return whole === 0 ? null : part / whole;
}

export function statsFigures(category: StatsCategory): StatsFigures {
    const games = category.places.reduce((sum, count) => sum + count, 0);
    const placeSum = category.places.reduce((sum, count, index) => sum + (index + 1) * count, 0);
    const wins = category.winsRiichi + category.winsOpen + category.winsDama;
    const finalScore = ratio(category.finalScoreTenths, games);
    return {
        avgFinalScore: finalScore === null ? null : finalScore / FINAL_SCORE_TENTHS,
        avgPlace: ratio(placeSum, games),
        avgWinPoints: ratio(category.winPoints, wins),
        avgWinTurn: ratio(category.winTurns, wins),
        callRate: ratio(category.called, category.rounds),
        damaShare: ratio(category.winsDama, wins),
        dealInRate: ratio(category.dealIns, category.rounds),
        games,
        maxDealerRepeats: category.maxDealerRepeats,
        negativeRate: ratio(category.negative, games),
        openShare: ratio(category.winsOpen, wins),
        placeRates: category.places.map((count) => ratio(count, games)),
        riichiRate: ratio(category.riichi, category.rounds),
        riichiShare: ratio(category.winsRiichi, wins),
        tobiRate: ratio(category.tobi, games),
        tsumoRate: ratio(category.tsumo, wins),
        winRate: ratio(wins, category.rounds),
        wins,
    };
}

function isCount(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function parseCount(value: unknown): number | null {
    if (value === undefined) {
        return 0;
    }
    return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function parsePlaces(value: unknown): readonly number[] | null {
    if (value === undefined) {
        return Array.from({ length: PLACE_COUNT }, () => 0);
    }
    if (!Array.isArray(value) || value.length !== PLACE_COUNT || !value.every(isCount)) {
        return null;
    }
    return value;
}

function byCountThenId(left: YakuCount, right: YakuCount): number {
    return right.count - left.count || left.id - right.id;
}

function parseYakuCount(key: string, count: unknown): YakuCount | null {
    const id = Number(key);
    return isCount(id) && isCount(count) ? { count, id } : null;
}

function parseYaku(value: unknown): readonly YakuCount[] | null {
    if (value === undefined) {
        return [];
    }
    if (!isRecord(value)) {
        return null;
    }
    const entries = Object.entries(value).map(([key, count]) => parseYakuCount(key, count));
    return entries.includes(null)
        ? null
        : entries.filter((entry) => entry !== null).toSorted(byCountThenId);
}

function parseCounters(value: Record<string, unknown>): StatsCounters | null {
    let valid = true;
    function read(field: string): number {
        const count = parseCount(value[field]);
        valid &&= count !== null;
        return count ?? 0;
    }
    const counters: StatsCounters = {
        called: read("called"),
        dealIns: read("deal_ins"),
        finalScoreTenths: read("final_score_tenths"),
        maxDealerRepeats: read("max_dealer_repeats"),
        negative: read("negative"),
        riichi: read("riichi"),
        rounds: read("rounds"),
        tobi: read("tobi"),
        tsumo: read("tsumo"),
        winPoints: read("win_points"),
        winTurns: read("win_turns"),
        winsDama: read("wins_dama"),
        winsOpen: read("wins_open"),
        winsRiichi: read("wins_riichi"),
    };
    return valid ? counters : null;
}

function parseCategory(value: unknown): StatsCategory | null {
    if (!isRecord(value) || typeof value.game_type !== "string") {
        return null;
    }
    const counters = parseCounters(value);
    const places = parsePlaces(value.places);
    const yaku = parseYaku(value.yaku);
    if (counters === null || places === null || yaku === null) {
        return null;
    }
    return { ...counters, gameType: value.game_type, places, yaku };
}

export function parseStats(data: unknown): readonly StatsCategory[] | null {
    if (!isRecord(data) || !Array.isArray(data.categories)) {
        return null;
    }
    const categories = data.categories.map(parseCategory);
    return categories.includes(null) ? null : categories.filter((category) => category !== null);
}
