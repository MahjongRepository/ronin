import { isRecord } from "@/api";

const PLACE_COUNT = 4;
const YAKU_IPPATSU = 3;
const YAKU_DOUBLE_RIICHI = 8;

type WinLimit =
    | "baiman"
    | "haneman"
    | "kazoe_yakuman"
    | "mangan"
    | "none"
    | "sanbaiman"
    | "yakuman";

export const STATS_TABS = ["overview", "riichi", "calls", "value"] as const;

export type StatsTab = (typeof STATS_TABS)[number];

export interface YakuCount {
    readonly count: number;
    readonly id: number;
}

export interface StatsCounters {
    readonly called: number;
    readonly calledDealIns: number;
    readonly dealInPoints: number;
    readonly dealIns: number;
    readonly dealerRounds: number;
    readonly dealerWins: number;
    readonly exhaustiveDraws: number;
    readonly maxDealerRepeats: number;
    readonly negative: number;
    readonly riichi: number;
    readonly riichiChased: number;
    readonly riichiChasing: number;
    readonly riichiDealIns: number;
    readonly riichiFuriten: number;
    readonly riichiMultiWait: number;
    readonly riichiTurns: number;
    readonly rounds: number;
    readonly scoreDelta: number;
    readonly tenpaiAtDraw: number;
    readonly tsumo: number;
    readonly winHan: number;
    readonly winPoints: number;
    readonly winTurns: number;
    readonly winsDama: number;
    readonly winsOpen: number;
    readonly winsRiichi: number;
    readonly winsUradora: number;
}

export interface StatsCategory extends StatsCounters {
    readonly gameType: string;
    readonly places: readonly number[];
    readonly winLimits: Readonly<Record<WinLimit, number>>;
    readonly yaku: readonly YakuCount[];
}

export interface StatsFigures {
    readonly avgDealInPoints: number | null;
    readonly avgHan: number | null;
    readonly avgPlace: number | null;
    readonly avgRiichiTurn: number | null;
    readonly avgWinPoints: number | null;
    readonly avgWinTurn: number | null;
    readonly callRate: number | null;
    readonly calledDealInRate: number | null;
    readonly calledWinRate: number | null;
    readonly damaShare: number | null;
    readonly dealInLossPerRound: number | null;
    readonly dealInRate: number | null;
    readonly dealerWinRate: number | null;
    readonly doubleRiichiWins: number;
    readonly drawRate: number | null;
    readonly firstRiichiRate: number | null;
    readonly games: number;
    readonly handBalancePerRound: number | null;
    readonly ippatsuRate: number | null;
    readonly manganOrMoreRate: number | null;
    readonly maxDealerRepeats: number;
    readonly negativeRate: number | null;
    readonly openShare: number | null;
    readonly placeRates: readonly (number | null)[];
    readonly pointsPerRound: number | null;
    readonly riichiChasedRate: number | null;
    readonly riichiChasingRate: number | null;
    readonly riichiDealInRate: number | null;
    readonly riichiFuritenRate: number | null;
    readonly riichiMultiWaitRate: number | null;
    readonly riichiRate: number | null;
    readonly riichiShare: number | null;
    readonly riichiWinRate: number | null;
    readonly tenpaiAtDrawRate: number | null;
    readonly topTwoRate: number | null;
    readonly tsumoRate: number | null;
    readonly uradoraRate: number | null;
    readonly winIncomePerRound: number | null;
    readonly winRate: number | null;
    readonly wins: number;
    readonly yakumanWins: number;
}

export interface StatsState {
    categories: readonly StatsCategory[] | null;
    guest: boolean;
    loadFailed: boolean;
    tab: StatsTab;
}

export function statsTab(value: string | null): StatsTab {
    return STATS_TABS.find((tab) => tab === value) ?? "overview";
}

export function createStatsState(tab: StatsTab): StatsState {
    return { categories: null, guest: false, loadFailed: false, tab };
}

function ratio(part: number, whole: number): number | null {
    return whole === 0 ? null : part / whole;
}

function yakuCount(category: StatsCategory, id: number): number {
    return category.yaku.find((entry) => entry.id === id)?.count ?? 0;
}

export function statsFigures(category: StatsCategory): StatsFigures {
    const games = category.places.reduce((sum, count) => sum + count, 0);
    const placeSum = category.places.reduce((sum, count, index) => sum + (index + 1) * count, 0);
    const topTwo = category.places.slice(0, 2).reduce((sum, count) => sum + count, 0);
    const wins = category.winsRiichi + category.winsOpen + category.winsDama;
    const yakumanWins = category.winLimits.yakuman + category.winLimits.kazoe_yakuman;
    const { rounds } = category;
    return {
        avgDealInPoints: ratio(category.dealInPoints, category.dealIns),
        avgHan: ratio(category.winHan, wins - yakumanWins),
        avgPlace: ratio(placeSum, games),
        avgRiichiTurn: ratio(category.riichiTurns, category.riichi),
        avgWinPoints: ratio(category.winPoints, wins),
        avgWinTurn: ratio(category.winTurns, wins),
        callRate: ratio(category.called, rounds),
        calledDealInRate: ratio(category.calledDealIns, category.called),
        calledWinRate: ratio(category.winsOpen, category.called),
        damaShare: ratio(category.winsDama, wins),
        dealInLossPerRound: ratio(category.dealInPoints, rounds),
        dealInRate: ratio(category.dealIns, rounds),
        dealerWinRate: ratio(category.dealerWins, category.dealerRounds),
        doubleRiichiWins: yakuCount(category, YAKU_DOUBLE_RIICHI),
        drawRate: ratio(category.exhaustiveDraws, rounds),
        firstRiichiRate: ratio(category.riichi - category.riichiChasing, category.riichi),
        games,
        handBalancePerRound: ratio(category.winPoints - category.dealInPoints, rounds),
        ippatsuRate: ratio(yakuCount(category, YAKU_IPPATSU), category.winsRiichi),
        manganOrMoreRate: ratio(wins - category.winLimits.none, wins),
        maxDealerRepeats: category.maxDealerRepeats,
        negativeRate: ratio(category.negative, games),
        openShare: ratio(category.winsOpen, wins),
        placeRates: category.places.map((count) => ratio(count, games)),
        pointsPerRound: ratio(category.scoreDelta, rounds),
        riichiChasedRate: ratio(category.riichiChased, category.riichi),
        riichiChasingRate: ratio(category.riichiChasing, category.riichi),
        riichiDealInRate: ratio(category.riichiDealIns, category.riichi),
        riichiFuritenRate: ratio(category.riichiFuriten, category.riichi),
        riichiMultiWaitRate: ratio(category.riichiMultiWait, category.riichi),
        riichiRate: ratio(category.riichi, rounds),
        riichiShare: ratio(category.winsRiichi, wins),
        riichiWinRate: ratio(category.winsRiichi, category.riichi),
        tenpaiAtDrawRate: ratio(category.tenpaiAtDraw, category.exhaustiveDraws),
        topTwoRate: ratio(topTwo, games),
        tsumoRate: ratio(category.tsumo, wins),
        uradoraRate: ratio(category.winsUradora, category.winsRiichi),
        winIncomePerRound: ratio(category.winPoints, rounds),
        winRate: ratio(wins, rounds),
        wins,
        yakumanWins,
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

function parseWinLimits(value: unknown): Readonly<Record<WinLimit, number>> | null {
    if (value !== undefined && !isRecord(value)) {
        return null;
    }
    const codes: Readonly<Record<string, unknown>> = value ?? {};
    let valid = true;
    function read(code: WinLimit): number {
        const count = parseCount(codes[code]);
        valid &&= count !== null && count >= 0;
        return count ?? 0;
    }
    const limits = {
        baiman: read("baiman"),
        haneman: read("haneman"),
        kazoe_yakuman: read("kazoe_yakuman"),
        mangan: read("mangan"),
        none: read("none"),
        sanbaiman: read("sanbaiman"),
        yakuman: read("yakuman"),
    };
    return valid ? limits : null;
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
        calledDealIns: read("called_deal_ins"),
        dealInPoints: read("deal_in_points"),
        dealIns: read("deal_ins"),
        dealerRounds: read("dealer_rounds"),
        dealerWins: read("dealer_wins"),
        exhaustiveDraws: read("exhaustive_draws"),
        maxDealerRepeats: read("max_dealer_repeats"),
        negative: read("negative"),
        riichi: read("riichi"),
        riichiChased: read("riichi_chased"),
        riichiChasing: read("riichi_chasing"),
        riichiDealIns: read("riichi_deal_ins"),
        riichiFuriten: read("riichi_furiten"),
        riichiMultiWait: read("riichi_multi_wait"),
        riichiTurns: read("riichi_turns"),
        rounds: read("rounds"),
        scoreDelta: read("score_delta"),
        tenpaiAtDraw: read("tenpai_at_draw"),
        tsumo: read("tsumo"),
        winHan: read("win_han"),
        winPoints: read("win_points"),
        winTurns: read("win_turns"),
        winsDama: read("wins_dama"),
        winsOpen: read("wins_open"),
        winsRiichi: read("wins_riichi"),
        winsUradora: read("wins_uradora"),
    };
    return valid ? counters : null;
}

function parseCategory(value: unknown): StatsCategory | null {
    if (!isRecord(value) || typeof value.game_type !== "string") {
        return null;
    }
    const counters = parseCounters(value);
    const places = parsePlaces(value.places);
    const winLimits = parseWinLimits(value.win_limits);
    const yaku = parseYaku(value.yaku);
    if (counters === null || places === null || winLimits === null || yaku === null) {
        return null;
    }
    return { ...counters, gameType: value.game_type, places, winLimits, yaku };
}

export function parseStats(data: unknown): readonly StatsCategory[] | null {
    if (!isRecord(data) || !Array.isArray(data.categories)) {
        return null;
    }
    const categories = data.categories.map(parseCategory);
    return categories.includes(null) ? null : categories.filter((category) => category !== null);
}
