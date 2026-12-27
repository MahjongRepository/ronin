import { isCount, isRecord } from "@/api";
import { type ColumnSort, nextColumnSort } from "@/column-sort";
import { FOUR_PLAYER, GAME_MODES, type GameMode, gameModeOfType } from "@/game-modes";
import { gameTypeNameKey } from "@/game-types";
import { type Medals, parseMedals } from "@/medals";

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

export interface StatsTotals extends StatsCounters {
    readonly places: readonly number[];
    readonly winLimits: Readonly<Record<WinLimit, number>>;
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
    readonly username: string;
}

const PLAYER_FIGURES = [
    "games",
    "avgPlace",
    "topTwoRate",
    "winRate",
    "dealInRate",
    "riichiRate",
    "callRate",
    "pointsPerRound",
] as const satisfies readonly (keyof StatsFigures)[];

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
    readonly figures: StatsFigures;
    readonly username: string;
}

export interface PlayersView {
    readonly gameType: string;
    readonly showBots: boolean;
    readonly sort: PlayersSort;
}

const LOW_FIRST_COLUMNS: ReadonlySet<PlayerColumn> = new Set([
    "username",
    "avgPlace",
    "dealInRate",
]);

export const DEFAULT_PLAYERS_SORT: PlayersSort = { column: "games", descending: true };

export const PLAYERS_PAGE_SIZE = 50;

export interface PlayersPage {
    readonly count: number;
    readonly first: number;
    readonly index: number;
    readonly rows: readonly PlayerRow[];
    readonly total: number;
}

export interface PlayersListState {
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
    "mode" | "playersPage" | "playersSort" | "showBots"
>;

const MODE_PARAM = "type";

export function gameModeParam(params: URLSearchParams): GameMode | null {
    return gameModeOfType(params.get(MODE_PARAM));
}

export function showBotsParam(params: URLSearchParams): boolean {
    return params.get("bots") === "1";
}

function playersListParams(params: URLSearchParams): PlayersListParams {
    const mode = gameModeParam(params) ?? FOUR_PLAYER;
    return {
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

function modeParams(
    mode: GameMode,
    bareAddressMode: GameMode | null = FOUR_PLAYER,
): URLSearchParams {
    return new URLSearchParams(mode === bareAddressMode ? {} : { [MODE_PARAM]: mode.gameType });
}

function addressWithQuery(path: string, params: URLSearchParams): string {
    const query = params.toString();
    return query === "" ? path : `${path}?${query}`;
}

export function playersListAddress(list: PlayersListParams): string {
    const params = modeParams(list.mode);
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
    bareAddressMode: GameMode | null = FOUR_PLAYER,
): string {
    return addressWithQuery(
        `${PLAYERS_LIST_PATH}/${encodeURIComponent(username)}`,
        modeParams(mode, bareAddressMode),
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
    const params = modeParams(mode);
    if (showBots) {
        params.set("bots", "1");
    }
    return addressWithQuery("/stats/yakuman", params);
}

export function yakumanListHref(mode: GameMode | null): string {
    return yakumanListAddress({ mode: mode ?? FOUR_PLAYER, showBots: false });
}

export function ownStatsHref(mode: GameMode | null): string {
    return addressWithQuery("/stats", modeParams(mode ?? FOUR_PLAYER));
}

const GUEST_NAME = /^Nanashi-\d+$/u;

/** A known mode is always spelled out, since a card without one opens on the player's first mode with games. */
export function statsPathOfPlayer(name: string, mode: GameMode | null): string | null {
    if (GUEST_NAME.test(name)) {
        return null;
    }
    return mode === null ? playerStatsPath(name) : playerStatsPath(name, mode, null);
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

function comparePlayers(sort: PlayersSort): (left: PlayerRow, right: PlayerRow) => number {
    return (left, right) => {
        const byColumn =
            sort.column === "username"
                ? left.username.localeCompare(right.username) * (sort.descending ? -1 : 1)
                : compareFigure(
                      left.figures[sort.column],
                      right.figures[sort.column],
                      sort.descending,
                  );
        return (
            byColumn ||
            right.figures.games - left.figures.games ||
            left.username.localeCompare(right.username)
        );
    };
}

export function playerRows(
    players: readonly StatsPlayer[],
    view: PlayersView,
): readonly PlayerRow[] {
    return players
        .filter(
            (player) =>
                player.category.gameType === view.gameType && (view.showBots || !player.isBot),
        )
        .map((player) => ({ figures: statsFigures(player.category), username: player.username }))
        .toSorted(comparePlayers(view.sort));
}

function ratio(part: number, whole: number): number | null {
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

export function parseTotals(value: unknown): StatsTotals | null {
    if (!isRecord(value)) {
        return null;
    }
    const counters = parseCounters(value);
    const places = parsePlaces(value.places);
    const winLimits = parseWinLimits(value.win_limits);
    const yaku = parseYaku(value.yaku);
    if (counters === null || places === null || winLimits === null || yaku === null) {
        return null;
    }
    return { ...counters, places, winLimits, yaku };
}

function parseCategory(value: unknown): StatsCategory | null {
    if (!isRecord(value) || typeof value.game_type !== "string") {
        return null;
    }
    const totals = parseTotals(value);
    return totals === null ? null : { ...totals, gameType: value.game_type };
}

function isOfKnownType(value: unknown): boolean {
    return (
        !isRecord(value) ||
        typeof value.game_type !== "string" ||
        gameTypeNameKey(value.game_type) !== null
    );
}

export function parseStats(data: unknown): readonly StatsCategory[] | null {
    if (!isRecord(data) || !Array.isArray(data.categories)) {
        return null;
    }
    const categories = data.categories.filter(isOfKnownType).map(parseCategory);
    return categories.includes(null) ? null : categories.filter((category) => category !== null);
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

function parsePlayer(value: unknown): StatsPlayer | null {
    if (
        !isRecord(value) ||
        typeof value.username !== "string" ||
        typeof value.is_bot !== "boolean"
    ) {
        return null;
    }
    const category = parseCategory(value);
    return category === null ? null : { category, isBot: value.is_bot, username: value.username };
}

export function parsePlayers(data: unknown): readonly StatsPlayer[] | null {
    if (!isRecord(data) || !Array.isArray(data.players)) {
        return null;
    }
    const players = data.players.filter(isOfKnownType).map(parsePlayer);
    return players.includes(null) ? null : players.filter((player) => player !== null);
}

export interface PlayerStatsCard {
    readonly categories: readonly StatsCategory[];
    readonly isBot: boolean;
    readonly medals: Medals;
    readonly username: string;
}

export interface PlayerStatsState {
    card: PlayerStatsCard | null;
    chosenMode: GameMode | null;
    loadFailed: boolean;
    notFound: boolean;
    viewer: string | null;
}

export function createPlayerStatsState(chosenMode: GameMode | null = null): PlayerStatsState {
    return { card: null, chosenMode, loadFailed: false, notFound: false, viewer: null };
}

export function categoryOfMode(card: PlayerStatsCard, mode: GameMode): StatsCategory | undefined {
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
    const categories = parseStats(data);
    const medals = parseMedals(data.medals);
    return categories === null || medals === null
        ? null
        : { categories, isBot: data.is_bot, medals, username: data.username };
}

export function playersListPage(
    state: PlayersListState,
    players: readonly StatsPlayer[],
): PlayersPage {
    const view = {
        gameType: state.mode.gameType,
        showBots: state.showBots,
        sort: state.playersSort,
    };
    return playersPage(playerRows(players, view), state.playersPage);
}
