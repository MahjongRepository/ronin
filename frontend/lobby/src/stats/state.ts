import { RANK_CODES, type RankCode } from "@ronin/shared/rank-names";

import { isCount, isRecord } from "@/api";
import { type ColumnSort, nextColumnSort } from "@/column-sort";
import {
    FOUR_PLAYER,
    type GameMode,
    type LengthChoice,
    gameLengthNamed,
    gameLengthOfType,
    gameModeOfType,
} from "@/game-modes";
import { gameTypeNameKey } from "@/game-types";
import { readRank } from "@/ranks";

const PLACE_COUNT = 4;
const YAKU_IPPATSU = 3;
const YAKU_DOUBLE_RIICHI = 8;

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
    readonly winsBelowMangan: number;
    readonly winsDama: number;
    readonly winsOpen: number;
    readonly winsRiichi: number;
    readonly winsUradora: number;
    readonly winsYakuman: number;
}

export interface StatsTotals extends StatsCounters {
    readonly places: readonly number[];
    readonly yaku: readonly YakuCount[];
}

export interface StatsCategory extends StatsTotals {
    readonly gameType: string;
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

export interface StatsPlayer {
    readonly category: StatsCategory;
    readonly isBot: boolean;
    readonly rank: PlayerRank | null;
    readonly username: string;
}

export interface PlayerRank {
    readonly code: RankCode;
    readonly points: number;
}

export interface PlayerRowFigures extends StatsFigures {
    readonly rank: PlayerRank | null;
}

const PLAYER_FIGURES = [
    "rank",
    "games",
    "avgPlace",
    "topTwoRate",
    "winRate",
    "dealInRate",
    "riichiRate",
    "callRate",
    "pointsPerRound",
] as const satisfies readonly (keyof PlayerRowFigures)[];

export type PlayerFigure = (typeof PLAYER_FIGURES)[number];

export type PlayerColumn = "username" | PlayerFigure;

export function topTwoLeavesSeveralPlaces(mode: GameMode): boolean {
    return mode.seatCount - 2 > 1;
}

export function playerFigures(mode: GameMode): readonly PlayerFigure[] {
    return topTwoLeavesSeveralPlaces(mode)
        ? PLAYER_FIGURES
        : PLAYER_FIGURES.filter((figure) => figure !== "topTwoRate");
}

export type PlayersSort = ColumnSort<PlayerColumn>;

export interface PlayerRow {
    readonly figures: PlayerRowFigures;
    readonly isBot: boolean;
    readonly username: string;
}

export interface PlayersView {
    readonly length: LengthChoice;
    readonly mode: GameMode;
    readonly showBots: boolean;
    readonly sort: PlayersSort;
}

const LOW_FIRST_COLUMNS: ReadonlySet<PlayerColumn> = new Set([
    "username",
    "avgPlace",
    "dealInRate",
]);

export const DEFAULT_PLAYERS_SORT: PlayersSort = { column: "rank", descending: true };

export const PLAYERS_PAGE_SIZE = 50;

export interface PlayersPage {
    readonly count: number;
    readonly first: number;
    readonly index: number;
    readonly rows: readonly PlayerRow[];
    readonly total: number;
}

export interface PlayersListState {
    length: LengthChoice;
    loadFailed: boolean;
    mode: GameMode;
    players: readonly StatsPlayer[] | null;
    playersPage: number;
    playersSort: PlayersSort;
    showBots: boolean;
    username: string | null;
}

function isPlayerColumn(value: string | null): value is PlayerColumn {
    return value === "username" || PLAYER_FIGURES.some((figure) => figure === value);
}

export function playersSortInMode(sort: PlayersSort, mode: GameMode): PlayersSort {
    const { column } = sort;
    return column === "username" || playerFigures(mode).includes(column)
        ? sort
        : DEFAULT_PLAYERS_SORT;
}

function playersSortParam(params: URLSearchParams): PlayersSort {
    const column = params.get("sort");
    if (!isPlayerColumn(column)) {
        return DEFAULT_PLAYERS_SORT;
    }
    const order = params.get("order");
    return {
        column,
        descending: order === null ? !LOW_FIRST_COLUMNS.has(column) : order !== "asc",
    };
}

function playersPageParam(params: URLSearchParams): number {
    const page = Number(params.get("page"));
    return Number.isInteger(page) && page > 1 ? page - 1 : 0;
}

export type PlayersListParams = Pick<
    PlayersListState,
    "length" | "mode" | "playersPage" | "playersSort" | "showBots"
>;

const MODE_PARAM = "type";
const LENGTH_PARAM = "length";

export function gameLengthParam(params: URLSearchParams): LengthChoice {
    return gameLengthNamed(params.get(LENGTH_PARAM));
}

export function gameModeParam(params: URLSearchParams): GameMode | null {
    return gameModeOfType(params.get(MODE_PARAM));
}

export function showBotsParam(params: URLSearchParams): boolean {
    return params.get("bots") === "1";
}

function playersListParams(params: URLSearchParams): PlayersListParams {
    const mode = gameModeParam(params) ?? FOUR_PLAYER;
    return {
        length: gameLengthParam(params),
        mode,
        playersPage: playersPageParam(params),
        playersSort: playersSortInMode(playersSortParam(params), mode),
        showBots: showBotsParam(params),
    };
}

export function createPlayersListState(url: URL): PlayersListState {
    return {
        loadFailed: false,
        players: null,
        ...playersListParams(url.searchParams),
        username: null,
    };
}

export function playersListInMode<List extends PlayersListParams>(
    list: List,
    mode: GameMode,
): List {
    return mode === list.mode
        ? list
        : { ...list, mode, playersPage: 0, playersSort: playersSortInMode(list.playersSort, mode) };
}

export function playersListOfLength<List extends PlayersListParams>(
    list: List,
    length: LengthChoice,
): List {
    return length === list.length ? list : { ...list, length, playersPage: 0 };
}

export function defaultPlayersList(): PlayersListParams {
    return playersListParams(new URLSearchParams());
}

export const PLAYERS_LIST_PATH = "/stats/players";

function isDefaultSort(sort: PlayersSort): boolean {
    return (
        sort.column === DEFAULT_PLAYERS_SORT.column &&
        sort.descending === DEFAULT_PLAYERS_SORT.descending
    );
}

function choiceParams(
    mode: GameMode,
    length: LengthChoice,
    bareAddressMode: GameMode | null = FOUR_PLAYER,
): URLSearchParams {
    return new URLSearchParams({
        ...(mode === bareAddressMode ? {} : { [MODE_PARAM]: mode.gameType }),
        ...(length === null ? {} : { [LENGTH_PARAM]: length }),
    });
}

function addressWithQuery(path: string, params: URLSearchParams): string {
    const query = params.toString();
    return query === "" ? path : `${path}?${query}`;
}

export function playersListAddress(list: PlayersListParams): string {
    const params = choiceParams(list.mode, list.length);
    if (!isDefaultSort(list.playersSort)) {
        params.set("sort", list.playersSort.column);
        params.set("order", list.playersSort.descending ? "desc" : "asc");
    }
    if (list.playersPage > 0) {
        params.set("page", String(list.playersPage + 1));
    }
    if (list.showBots) {
        params.set("bots", "1");
    }
    return addressWithQuery(PLAYERS_LIST_PATH, params);
}

export function playerStatsPath(
    username: string,
    mode: GameMode = FOUR_PLAYER,
    length: LengthChoice = null,
    bareAddressMode: GameMode | null = FOUR_PLAYER,
): string {
    return addressWithQuery(
        `${PLAYERS_LIST_PATH}/${encodeURIComponent(username)}`,
        choiceParams(mode, length, bareAddressMode),
    );
}

export function playerAchievementsPath(username: string): string {
    return `${PLAYERS_LIST_PATH}/${encodeURIComponent(username)}/achievements`;
}

export interface YakumanListParams {
    readonly mode: GameMode;
    readonly showBots: boolean;
}

export function yakumanListAddress({ mode, showBots }: YakumanListParams): string {
    const params = choiceParams(mode, null);
    if (showBots) {
        params.set("bots", "1");
    }
    return addressWithQuery("/stats/yakuman", params);
}

export function yakumanListHref(mode: GameMode | null): string {
    return yakumanListAddress({ mode: mode ?? FOUR_PLAYER, showBots: false });
}

export function ownStatsHref(mode: GameMode | null, length: LengthChoice): string {
    return addressWithQuery(
        "/stats",
        choiceParams(mode ?? FOUR_PLAYER, length, mode === null ? FOUR_PLAYER : null),
    );
}

const GUEST_NAME = /^Nanashi-\d+$/u;

const BOT_WITHOUT_STATS = /^ai-tsumogiri-[1-4]$/u;

const LEVELLED_BOT_SEAT = /^(?<level>ai-(?:easy|medium|hard))-\d+$/u;

/** A known mode is always spelled out, since a card without one opens on the player's first mode with games. */
export function statsPathOfPlayer(
    name: string,
    mode: GameMode | null,
    length: LengthChoice = null,
): string | null {
    if (GUEST_NAME.test(name) || BOT_WITHOUT_STATS.test(name)) {
        return null;
    }
    const username = LEVELLED_BOT_SEAT.exec(name)?.groups?.level ?? name;
    return mode === null
        ? playerStatsPath(username)
        : playerStatsPath(username, mode, length, null);
}

export function nextPlayersSort(current: PlayersSort, column: PlayerColumn): PlayersSort {
    return nextColumnSort(current, column, LOW_FIRST_COLUMNS);
}

function compareFigure(left: number | null, right: number | null, descending: boolean): number {
    if (left === null || right === null) {
        return Number(left === null) - Number(right === null);
    }
    return descending ? right - left : left - right;
}

function sortValue(figures: PlayerRowFigures, column: PlayerFigure): number | null {
    if (column !== "rank") {
        return figures[column];
    }
    return figures.rank === null ? null : RANK_CODES.indexOf(figures.rank.code);
}

function comparePointsWithinRank(left: PlayerRow, right: PlayerRow, descending: boolean): number {
    return (
        compareFigure(
            left.figures.rank?.points ?? null,
            right.figures.rank?.points ?? null,
            descending,
        ) || Number(left.isBot) - Number(right.isBot)
    );
}

function comparePlayers(sort: PlayersSort): (left: PlayerRow, right: PlayerRow) => number {
    return (left, right) => {
        const byColumn =
            sort.column === "username"
                ? left.username.localeCompare(right.username) * (sort.descending ? -1 : 1)
                : compareFigure(
                      sortValue(left.figures, sort.column),
                      sortValue(right.figures, sort.column),
                      sort.descending,
                  );
        return (
            byColumn ||
            (sort.column === "rank" ? comparePointsWithinRank(left, right, sort.descending) : 0) ||
            right.figures.games - left.figures.games ||
            left.username.localeCompare(right.username)
        );
    };
}

export function isChosenType(gameType: string, mode: GameMode, length: LengthChoice): boolean {
    return (
        gameModeOfType(gameType) === mode &&
        (length === null || gameLengthOfType(gameType) === length)
    );
}

export function playerRows(
    players: readonly StatsPlayer[],
    view: PlayersView,
): readonly PlayerRow[] {
    const chosenByUsername = new Map<string, readonly StatsPlayer[]>();
    for (const player of players) {
        const isChosen = isChosenType(player.category.gameType, view.mode, view.length);
        if (isChosen && (view.showBots || !player.isBot)) {
            const others = chosenByUsername.get(player.username) ?? [];
            chosenByUsername.set(player.username, [...others, player]);
        }
    }
    return [...chosenByUsername]
        .map(([username, sameUser]) => ({
            figures: {
                ...statsFigures(mergedTotals(sameUser.map(({ category }) => category))),
                rank: sameUser[0]?.rank ?? null,
            },
            isBot: sameUser.some(({ isBot }) => isBot),
            username,
        }))
        .toSorted(comparePlayers(view.sort));
}

export function ratio(part: number, whole: number): number | null {
    return whole === 0 ? null : part / whole;
}

function yakuCount(category: StatsTotals, id: number): number {
    return category.yaku.find((entry) => entry.id === id)?.count ?? 0;
}

export function statsFigures(category: StatsTotals): StatsFigures {
    const games = category.places.reduce((sum, count) => sum + count, 0);
    const placeSum = category.places.reduce((sum, count, index) => sum + (index + 1) * count, 0);
    const topTwo = category.places.slice(0, 2).reduce((sum, count) => sum + count, 0);
    const wins = category.winsRiichi + category.winsOpen + category.winsDama;
    const { rounds, winsYakuman } = category;
    return {
        avgDealInPoints: ratio(category.dealInPoints, category.dealIns),
        avgHan: ratio(category.winHan, wins - winsYakuman),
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
        manganOrMoreRate: ratio(wins - category.winsBelowMangan, wins),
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
        yakumanWins: winsYakuman,
    };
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
        winsBelowMangan: read("wins_below_mangan"),
        winsDama: read("wins_dama"),
        winsOpen: read("wins_open"),
        winsRiichi: read("wins_riichi"),
        winsUradora: read("wins_uradora"),
        winsYakuman: read("wins_yakuman"),
    };
    return valid ? counters : null;
}

function mergedCounters(totals: readonly StatsCounters[]): StatsCounters {
    function sum(counter: keyof StatsCounters): number {
        return totals.reduce((total, counters) => total + counters[counter], 0);
    }
    return {
        called: sum("called"),
        calledDealIns: sum("calledDealIns"),
        dealInPoints: sum("dealInPoints"),
        dealIns: sum("dealIns"),
        dealerRounds: sum("dealerRounds"),
        dealerWins: sum("dealerWins"),
        exhaustiveDraws: sum("exhaustiveDraws"),
        maxDealerRepeats: Math.max(0, ...totals.map((counters) => counters.maxDealerRepeats)),
        negative: sum("negative"),
        riichi: sum("riichi"),
        riichiChased: sum("riichiChased"),
        riichiChasing: sum("riichiChasing"),
        riichiDealIns: sum("riichiDealIns"),
        riichiFuriten: sum("riichiFuriten"),
        riichiMultiWait: sum("riichiMultiWait"),
        riichiTurns: sum("riichiTurns"),
        rounds: sum("rounds"),
        scoreDelta: sum("scoreDelta"),
        tenpaiAtDraw: sum("tenpaiAtDraw"),
        tsumo: sum("tsumo"),
        winHan: sum("winHan"),
        winPoints: sum("winPoints"),
        winTurns: sum("winTurns"),
        winsBelowMangan: sum("winsBelowMangan"),
        winsDama: sum("winsDama"),
        winsOpen: sum("winsOpen"),
        winsRiichi: sum("winsRiichi"),
        winsUradora: sum("winsUradora"),
        winsYakuman: sum("winsYakuman"),
    };
}

function mergedYaku(totals: readonly StatsTotals[]): readonly YakuCount[] {
    const counts = new Map<number, number>();
    for (const { count, id } of totals.flatMap(({ yaku }) => yaku)) {
        counts.set(id, (counts.get(id) ?? 0) + count);
    }
    return [...counts].map(([id, count]) => ({ count, id })).toSorted(byCountThenId);
}

export function mergedTotals(totals: readonly StatsTotals[]): StatsTotals {
    return {
        ...mergedCounters(totals),
        places: Array.from({ length: PLACE_COUNT }, (_unused, index) =>
            totals.reduce((sum, { places }) => sum + (places[index] ?? 0), 0),
        ),
        yaku: mergedYaku(totals),
    };
}

export function parseTotals(value: unknown): StatsTotals | null {
    if (!isRecord(value)) {
        return null;
    }
    const counters = parseCounters(value);
    const places = parsePlaces(value.places);
    const yaku = parseYaku(value.yaku);
    if (counters === null || places === null || yaku === null) {
        return null;
    }
    return { ...counters, places, yaku };
}

export function parseCategory(value: unknown): StatsCategory | null {
    if (!isRecord(value) || typeof value.game_type !== "string") {
        return null;
    }
    const totals = parseTotals(value);
    return totals === null ? null : { ...totals, gameType: value.game_type };
}

export function isOfKnownType(value: unknown): boolean {
    return (
        !isRecord(value) ||
        typeof value.game_type !== "string" ||
        gameTypeNameKey(value.game_type) !== null
    );
}

export function playersPage(rows: readonly PlayerRow[], requested: number): PlayersPage {
    const count = Math.max(1, Math.ceil(rows.length / PLAYERS_PAGE_SIZE));
    const index = Math.min(Math.max(requested, 0), count - 1);
    const first = index * PLAYERS_PAGE_SIZE;
    return {
        count,
        first,
        index,
        rows: rows.slice(first, first + PLAYERS_PAGE_SIZE),
        total: rows.length,
    };
}

function parsePlayerRank(value: Record<string, unknown>): PlayerRank | null {
    const code = readRank(value.rank);
    return code !== null && isCount(value.points) ? { code, points: value.points } : null;
}

function parsePlayer(value: unknown): StatsPlayer | null {
    if (
        !isRecord(value) ||
        typeof value.username !== "string" ||
        typeof value.is_bot !== "boolean"
    ) {
        return null;
    }
    const category = parseCategory(value);
    return category === null
        ? null
        : {
              category,
              isBot: value.is_bot,
              rank: parsePlayerRank(value),
              username: value.username,
          };
}

export function parsePlayers(data: unknown): readonly StatsPlayer[] | null {
    if (!isRecord(data) || !Array.isArray(data.players)) {
        return null;
    }
    const players = data.players.filter(isOfKnownType).map(parsePlayer);
    return players.includes(null) ? null : players.filter((player) => player !== null);
}

export function playersListPage(
    state: PlayersListState,
    players: readonly StatsPlayer[],
): PlayersPage {
    const view = {
        length: state.length,
        mode: state.mode,
        showBots: state.showBots,
        sort: state.playersSort,
    };
    return playersPage(playerRows(players, view), state.playersPage);
}
