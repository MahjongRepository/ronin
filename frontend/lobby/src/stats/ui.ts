import { rankName } from "@ronin/shared/rank-names";
import { seasonName } from "@ronin/shared/season-name";
import { yakuName } from "@ronin/shared/yaku-names";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { pageFailedView } from "@/app/page-failed";
import { type GameLength, type GameMode, type LengthChoice } from "@/game-modes";
import { guestWarningTemplate } from "@/guest-warning-ui";
import { hintedText } from "@/hint";
import { historyUrl } from "@/history/state";
import { type MessageKey, formatNumber, t, tParts } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import { type Medals } from "@/medals";
import { medalsTemplate } from "@/medals-ui";
import { lengthFilterTemplate, modeSwitchTemplate, segmentsTemplate } from "@/mode-switch";
import { rankProgressTemplate } from "@/rank-progress";
import { seasonHint } from "@/season-hint";
import { sortHeader } from "@/sort-header";
import { playersListHref } from "@/stats/list-address";
import { placeLabels } from "@/stats/place-labels";
import {
    OPPONENTS,
    type Opponents,
    type PlayerStatsCard,
    type PlayerStatsState,
    type RankedGames,
    type RankedRecord,
    type RecentSize,
    type ShownStats,
    categoriesOf,
    isOwnPage,
    shownMode,
    statsOfOpponents,
} from "@/stats/player-state";
import { recentGamesBlock } from "@/stats/recent-ui";
import {
    type PlayerColumn,
    type PlayerFigure,
    type PlayerRow,
    type PlayerRowFigures,
    type PlayersListState,
    type PlayersPage,
    type StatsFigures,
    type StatsTotals,
    type YakuCount,
    ownStatsHref,
    playerAchievementsPath,
    playerFigures,
    playerStatsPath,
    playersListPage,
    statsFigures,
    topTwoLeavesSeveralPlaces,
    yakumanListHref,
} from "@/stats/state";

export interface PlayersListActions extends ListFilterActions {
    readonly selectLength: (length: LengthChoice) => void;
    readonly sortPlayers: (column: PlayerColumn) => void;
    readonly turnPlayersPage: (page: number) => void;
}

export interface StatsLandingState {
    guest: boolean;
    loadFailed: boolean;
}

export interface PlayerStatsView {
    readonly selectLength: (length: LengthChoice) => void;
    readonly selectMode: (mode: GameMode) => void;
    readonly selectOpponents: (opponents: Opponents | null) => void;
    readonly selectRecentSize: (length: GameLength, size: RecentSize) => void;
    readonly showAllGames: () => void;
    readonly showsAchievements: boolean;
    readonly username: string;
}

interface PlayerHeader {
    readonly isBot: boolean;
    readonly medals: Medals | null;
    readonly showsAchievements: boolean;
    readonly username: string;
}

type StatsSection = "all" | "mine" | "yakuman";

interface StatsChoice {
    readonly length: LengthChoice;
    readonly mode: GameMode;
}

interface PlayerFigureColumn {
    readonly label: MessageKey;
    readonly text: (figures: PlayerRowFigures) => string;
    readonly title?: MessageKey;
}

const NO_GAMES_OF_LENGTH: Readonly<Record<GameLength, MessageKey>> = {
    hanchan: "stats.empty_hanchan",
    tonpusen: "stats.empty_tonpusen",
};

const NO_VALUE = "—";
const DETAILS_COLUMNS = 3;
const PLAYERS_LOADING_ROWS = 8;

const SECTION_LINKS: readonly {
    href: (mode: GameMode | null, length: LengthChoice) => string;
    label: MessageKey;
    section: StatsSection;
}[] = [
    { href: ownStatsHref, label: "stats.tab.mine", section: "mine" },
    { href: playersListHref, label: "stats.tab.all", section: "all" },
    { href: yakumanListHref, label: "stats.tab.yakuman", section: "yakuman" },
];

const FIGURE_HINTS: Partial<Record<MessageKey, MessageKey>> = {
    "stats.deal_in_loss_per_round": "stats.hint.deal_in_loss_per_round",
    "stats.dealer_win_rate": "stats.hint.dealer_win_rate",
    "stats.hand_balance_per_round": "stats.hint.hand_balance_per_round",
    "stats.points_per_round": "stats.hint.points_per_round",
    "stats.riichi_multi_wait_rate": "stats.hint.riichi_multi_wait_rate",
    "stats.riichi_rate": "stats.hint.riichi_rate",
    "stats.win_income_per_round": "stats.hint.win_income_per_round",
};

const OPPONENTS_TEXTS: Readonly<Record<Opponents, { label: MessageKey; note: MessageKey }>> = {
    easy: { label: "stats.opponents.easy", note: "stats.opponents.note.easy" },
    hard: { label: "stats.opponents.hard", note: "stats.opponents.note.hard" },
    medium: { label: "stats.opponents.medium", note: "stats.opponents.note.medium" },
    mixed: { label: "stats.opponents.mixed", note: "stats.opponents.note.mixed" },
    people: { label: "stats.opponents.people", note: "stats.opponents.note.people" },
};

function percentText(rate: number | null): string {
    if (rate === null) {
        return NO_VALUE;
    }
    return formatNumber(rate, {
        maximumFractionDigits: 1,
        minimumFractionDigits: 1,
        style: "percent",
    });
}

function decimalText(value: number | null, digits: number): string {
    if (value === null) {
        return NO_VALUE;
    }
    return formatNumber(value, { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function wholeText(value: number | null): string {
    return value === null ? NO_VALUE : formatNumber(Math.round(value));
}

function signedText(value: number | null): string {
    if (value === null) {
        return NO_VALUE;
    }
    return formatNumber(value, { maximumFractionDigits: 0, signDisplay: "exceptZero" });
}

const PLAYER_FIGURE_COLUMNS: Readonly<Record<PlayerFigure, PlayerFigureColumn>> = {
    avgPlace: {
        label: "stats.players.column.avg_place",
        text: (figures) => decimalText(figures.avgPlace, 2),
        title: "stats.avg_place",
    },
    callRate: {
        label: "stats.players.column.call_rate",
        text: (figures) => percentText(figures.callRate),
        title: "stats.call_rate",
    },
    dealInRate: {
        label: "stats.players.column.deal_in_rate",
        text: (figures) => percentText(figures.dealInRate),
        title: "stats.deal_in_rate",
    },
    games: {
        label: "stats.players.column.games",
        text: (figures) => formatNumber(figures.games),
        title: "stats.games",
    },
    pointsPerRound: {
        label: "stats.players.column.points_per_round",
        text: (figures) => signedText(figures.pointsPerRound),
        title: "stats.points_per_round",
    },
    rank: {
        label: "stats.players.column.rank",
        text: ({ rank }) =>
            rank === null
                ? NO_VALUE
                : t("ranked.progress", {
                      points: formatNumber(rank.points),
                      rank: rankName(rank.code),
                  }),
    },
    riichiRate: {
        label: "stats.players.column.riichi_rate",
        text: (figures) => percentText(figures.riichiRate),
        title: "stats.riichi_rate",
    },
    topTwoRate: {
        label: "stats.players.column.top_two_rate",
        text: (figures) => percentText(figures.topTwoRate),
        title: "stats.top_two_rate",
    },
    winRate: {
        label: "stats.players.column.win_rate",
        text: (figures) => percentText(figures.winRate),
        title: "stats.win_rate",
    },
};

function barWidth(rate: number | null): string {
    return `${String((rate ?? 0) * 100)}%`;
}

function placeRow(label: MessageKey, rate: number | null): TemplateResult {
    return html`<div class="stats-bar-row">
        <dt>${t(label)}</dt>
        <dd>
            <span class="stats-bar" aria-hidden="true"
                ><span class="stats-bar-fill" style=${styleMap({ width: barWidth(rate) })}></span
            ></span>
            <span class="stats-value">${percentText(rate)}</span>
        </dd>
    </div>`;
}

function figureLabel(label: MessageKey): TemplateResult | string {
    const hint = FIGURE_HINTS[label];
    const text = t(label);
    if (hint === undefined) {
        return text;
    }
    return hintedText(text, t(hint));
}

function rateRow(label: MessageKey, value: string): TemplateResult {
    return html`<div class="stats-row">
        <dt><span>${figureLabel(label)}</span></dt>
        <dd class="stats-value">${value}</dd>
    </div>`;
}

function rankingBlock(figures: StatsFigures, mode: GameMode): TemplateResult {
    return html`<section class="stats-block">
        <h4>${t("stats.ranking.title")}</h4>
        <dl class="stats-bars">
            ${placeLabels(mode).map((label, index) => placeRow(label, figures.placeRates[index] ?? null))}
        </dl>
        ${
            topTwoLeavesSeveralPlaces(mode)
                ? html`<dl class="stats-rows stats-ranking-total">
                      ${rateRow("stats.top_two_rate", percentText(figures.topTwoRate))}
                  </dl>`
                : nothing
        }
    </section>`;
}

function pieStyle(figures: StatsFigures): Readonly<Record<string, string>> {
    const riichiEnd = (figures.riichiShare ?? 0) * 100;
    const openEnd = riichiEnd + (figures.openShare ?? 0) * 100;
    return {
        "--stats-open-end": `${String(openEnd)}%`,
        "--stats-riichi-end": `${String(riichiEnd)}%`,
    };
}

function shareRow(kind: string, label: MessageKey, share: number | null): TemplateResult {
    return html`<div class="stats-row">
        <dt><span class="stats-swatch stats-swatch--${kind}" aria-hidden="true"></span>${t(label)}</dt>
        <dd class="stats-value">${percentText(share)}</dd>
    </div>`;
}

function winsBlock(figures: StatsFigures): TemplateResult {
    return html`<section class="stats-block">
        <div class="stats-block-header">
            <h4>${t("stats.wins.title")}</h4>
            <small class="lobby-table-count">${t("stats.wins.count", { count: figures.wins })}</small>
        </div>
        <div class="stats-wins">
            <div
                class="stats-pie"
                aria-hidden="true"
                data-empty=${figures.wins === 0 ? "true" : "false"}
                style=${styleMap(pieStyle(figures))}
            ></div>
            <dl class="stats-rows">
                ${shareRow("riichi", "stats.wins.riichi", figures.riichiShare)}
                ${shareRow("open", "stats.wins.open", figures.openShare)}
                ${shareRow("dama", "stats.wins.dama", figures.damaShare)}
            </dl>
        </div>
    </section>`;
}

function detailsBlock(rows: readonly TemplateResult[], titled = false): TemplateResult {
    const rowCounts = {
        "--stats-details-paired-rows": String(Math.ceil(rows.length / 2)),
        "--stats-details-rows": String(Math.ceil(rows.length / DETAILS_COLUMNS)),
    };
    return html`<section class="stats-block">
        ${titled ? html`<h4>${t("stats.details.title")}</h4>` : nothing}
        <dl class="stats-details" style=${styleMap(rowCounts)}>
            ${rows}
        </dl>
    </section>`;
}

function overviewDetails(figures: StatsFigures): TemplateResult[] {
    return [
        rateRow("stats.games", formatNumber(figures.games)),
        rateRow("stats.avg_place", decimalText(figures.avgPlace, 2)),
        rateRow("stats.negative", percentText(figures.negativeRate)),
        rateRow("stats.win_rate", percentText(figures.winRate)),
        rateRow("stats.deal_in_rate", percentText(figures.dealInRate)),
        rateRow("stats.tsumo_rate", percentText(figures.tsumoRate)),
        rateRow("stats.call_rate", percentText(figures.callRate)),
        rateRow("stats.riichi_rate", percentText(figures.riichiRate)),
        rateRow("stats.draw_rate", percentText(figures.drawRate)),
        rateRow("stats.tenpai_at_draw", percentText(figures.tenpaiAtDrawRate)),
        rateRow("stats.avg_win_turn", decimalText(figures.avgWinTurn, 2)),
        rateRow("stats.max_dealer_repeats", formatNumber(figures.maxDealerRepeats)),
        rateRow("stats.dealer_win_rate", percentText(figures.dealerWinRate)),
        rateRow("stats.points_per_round", signedText(figures.pointsPerRound)),
    ];
}

function riichiDetails(figures: StatsFigures): TemplateResult[] {
    return [
        rateRow("stats.riichi_rate", percentText(figures.riichiRate)),
        rateRow("stats.riichi_win_rate", percentText(figures.riichiWinRate)),
        rateRow("stats.riichi_deal_in_rate", percentText(figures.riichiDealInRate)),
        rateRow("stats.first_riichi_rate", percentText(figures.firstRiichiRate)),
        rateRow("stats.riichi_chasing_rate", percentText(figures.riichiChasingRate)),
        rateRow("stats.riichi_chased_rate", percentText(figures.riichiChasedRate)),
        rateRow("stats.avg_riichi_turn", decimalText(figures.avgRiichiTurn, 2)),
        rateRow("stats.ippatsu_rate", percentText(figures.ippatsuRate)),
        rateRow("stats.uradora_rate", percentText(figures.uradoraRate)),
        rateRow("stats.double_riichi_wins", formatNumber(figures.doubleRiichiWins)),
        rateRow("stats.riichi_multi_wait_rate", percentText(figures.riichiMultiWaitRate)),
        rateRow("stats.riichi_furiten_rate", percentText(figures.riichiFuritenRate)),
    ];
}

function callsDetails(figures: StatsFigures): TemplateResult[] {
    return [
        rateRow("stats.call_rate", percentText(figures.callRate)),
        rateRow("stats.called_win_rate", percentText(figures.calledWinRate)),
        rateRow("stats.called_deal_in_rate", percentText(figures.calledDealInRate)),
        rateRow("stats.deal_in_rate", percentText(figures.dealInRate)),
        rateRow("stats.avg_deal_in_points", wholeText(figures.avgDealInPoints)),
        rateRow("stats.deal_in_loss_per_round", wholeText(figures.dealInLossPerRound)),
    ];
}

function valueDetails(figures: StatsFigures): TemplateResult[] {
    return [
        rateRow("stats.avg_win_points", wholeText(figures.avgWinPoints)),
        rateRow("stats.avg_han", decimalText(figures.avgHan, 2)),
        rateRow("stats.mangan_or_more_rate", percentText(figures.manganOrMoreRate)),
        rateRow("stats.yakuman_wins", formatNumber(figures.yakumanWins)),
        rateRow("stats.win_income_per_round", wholeText(figures.winIncomePerRound)),
        rateRow("stats.deal_in_loss_per_round", wholeText(figures.dealInLossPerRound)),
        rateRow("stats.hand_balance_per_round", signedText(figures.handBalancePerRound)),
    ];
}

function yakuBlock(yaku: readonly YakuCount[]): TemplateResult {
    return html`<section class="stats-block">
        <h4>${t("stats.yaku.title")}</h4>
        ${
            yaku.length === 0
                ? html`<p class="lobby-muted">${t("stats.yaku.empty")}</p>`
                : html`<ol class="stats-yaku">
                      ${yaku.map(
                          (entry) =>
                              html`<li>
                                  <span class="stats-yaku-name">${yakuName(entry.id)}</span>
                                  <span class="stats-value">${formatNumber(entry.count)}</span>
                              </li>`,
                      )}
                  </ol>`
        }
    </section>`;
}

function groupSection(title: MessageKey, content: TemplateResult): TemplateResult {
    return html`<section class="stats-group">
        <h3 class="stats-group-title">${t(title)}</h3>
        ${content}
    </section>`;
}

function cardTools(
    username: string,
    hasGames: boolean,
    choice: StatsChoice,
    view: PlayerStatsView,
): TemplateResult {
    return html`<div class="stats-tools stats-length-tools">
        ${lengthFilterTemplate(choice.length, view.selectLength)}
        ${
            hasGames
                ? html`<a class="stats-player-games" href=${playerGamesUrl(username, choice)}
                      >${t("stats.player.games")}</a
                  >`
                : nothing
        }
    </div>`;
}

export function totalsTemplate(totals: StatsTotals, mode: GameMode): TemplateResult {
    const figures = statsFigures(totals);
    return html`
        <section class="stats-group">
            <div class="stats-overview">${rankingBlock(figures, mode)} ${winsBlock(figures)}</div>
            ${detailsBlock(overviewDetails(figures), true)}
        </section>
        ${groupSection("stats.section.riichi", detailsBlock(riichiDetails(figures)))}
        ${groupSection("stats.section.calls", detailsBlock(callsDetails(figures)))}
        ${groupSection(
            "stats.section.value",
            html`${detailsBlock(valueDetails(figures))} ${yakuBlock(totals.yaku)}`,
        )}`;
}

export function guestWarning(): TemplateResult {
    return guestWarningTemplate({
        hint: (register) => tParts("stats.guest_hint", { register }),
        registerLabel: t("stats.guest_register_link"),
        title: t("stats.guest_title"),
    });
}

function emptyTemplate(title: MessageKey): TemplateResult {
    const table = html`<a href="/">${t("stats.empty_table")}</a>`;
    return html`<div class="lobby-empty lobby-empty--boxed">
        <p class="lobby-empty-title">${t(title)}</p>
        <p class="lobby-empty-hint">${tParts("stats.empty_hint", { table })}</p>
    </div>`;
}

export function sectionsNav(
    current: StatsSection | null,
    mode: GameMode | null,
    length: LengthChoice = null,
): TemplateResult {
    return html`<nav class="lobby-tabs stats-tabs" aria-label=${t("nav.stats")}>
        ${SECTION_LINKS.map(
            ({ href, label, section }) =>
                html`<a href=${href(mode, length)} aria-current=${section === current ? "page" : nothing}>
                    ${t(label)}
                </a>`,
        )}
    </nav>`;
}

function playerRowTemplate(row: PlayerRow, place: number, state: PlayersListState): TemplateResult {
    return html`<tr class=${row.username === state.username ? "ranking-own" : ""}>
        <td class="ranking-place">${formatNumber(place)}</td>
        <th scope="row" class="ranking-name">
            <a href=${playerStatsPath(row.username, state.mode, state.length)}>${row.username}</a>
        </th>
        ${playerFigures(state.mode).map(
            (figure) =>
                html`<td class="stats-value">${PLAYER_FIGURE_COLUMNS[figure].text(row.figures)}</td>`,
        )}
    </tr>`;
}

function playersTable(
    page: PlayersPage,
    state: PlayersListState,
    onSort: (column: PlayerColumn) => void,
): TemplateResult {
    const sort = { main: state.playersSort, onSort };
    return html`<div class="ranking-scroll">
        <table class="ranking">
            <thead>
                <tr>
                    <th scope="col" class="ranking-place">${t("stats.players.rank")}</th>
                    ${sortHeader({ column: "username", label: "stats.players.column.username" }, sort)}
                    ${playerFigures(state.mode).map((figure) =>
                        sortHeader({ column: figure, ...PLAYER_FIGURE_COLUMNS[figure] }, sort),
                    )}
                </tr>
            </thead>
            <tbody>
                ${page.rows.map((row, index) => playerRowTemplate(row, page.first + index + 1, state))}
            </tbody>
        </table>
    </div>`;
}

function pagerTemplate(
    page: PlayersPage,
    onPage: (page: number) => void,
): TemplateResult | typeof nothing {
    if (page.count === 1) {
        return nothing;
    }
    const range = { first: page.first + 1, last: page.first + page.rows.length, total: page.total };
    return html`<nav class="stats-pager" aria-label=${t("stats.players.pages")}>
        <button
            type="button"
            class="secondary"
            ?disabled=${page.index === 0}
            @click=${() => {
                onPage(page.index - 1);
            }}
        >
            ${t("stats.players.previous")}
        </button>
        <span class="stats-pager-range">${t("stats.players.range", range)}</span>
        <button
            type="button"
            class="secondary"
            ?disabled=${page.index === page.count - 1}
            @click=${() => {
                onPage(page.index + 1);
            }}
        >
            ${t("stats.players.next")}
        </button>
    </nav>`;
}

function botsSwitch(showBots: boolean, toggleBots: () => void): TemplateResult {
    return html`<button
        type="button"
        class="games-switch"
        role="switch"
        aria-checked=${showBots ? "true" : "false"}
        @click=${toggleBots}
    >
        <span class="games-switch-track" aria-hidden="true"></span>${t("stats.players.show_bots")}
    </button>`;
}

export interface ListFilterActions {
    readonly selectMode: (mode: GameMode) => void;
    readonly toggleBots: () => void;
}

export function listTools(
    { mode, showBots }: { readonly mode: GameMode; readonly showBots: boolean },
    actions: ListFilterActions,
    lengthFilter: TemplateResult | typeof nothing = nothing,
    seasonNote: TemplateResult | typeof nothing = nothing,
): TemplateResult {
    return html`<div class="stats-tools">
        ${modeSwitchTemplate(mode, actions.selectMode)} ${lengthFilter} ${botsSwitch(showBots, actions.toggleBots)} ${seasonNote}
    </div>`;
}

function ranksSeasonNote(): TemplateResult {
    const text = t("stats.players.season", { season: seasonName() });
    return html`<span class="stats-players-season">${hintedText(text, seasonHint())}</span>`;
}

function playersTemplate(state: PlayersListState, actions: PlayersListActions): TemplateResult {
    const { players } = state;
    const tools = listTools(
        state,
        actions,
        lengthFilterTemplate(state.length, actions.selectLength),
        ranksSeasonNote(),
    );
    if (players === null) {
        return html`<section class="lobby-section stats-category">
            ${tools}
            ${listLoadingTemplate("rows", PLAYERS_LOADING_ROWS)}
        </section>`;
    }
    const page = playersListPage(state, players);
    return html`<section class="lobby-section stats-category">
        ${tools}
        ${
            page.total === 0
                ? html`<p class="lobby-muted">${t("stats.players.empty")}</p>`
                : html`${playersTable(page, state, actions.sortPlayers)}
                  ${pagerTemplate(page, actions.turnPlayersPage)}`
        }
    </section>`;
}

export function renderStatsPage(host: HTMLElement, title: string, content: TemplateResult): void {
    document.title = t("page.title.with_page", { page: title });
    render(html`<div class="stats-page">${content}</div>`, host);
}

function landingTemplate(state: StatsLandingState, showsAchievements: boolean): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    if (state.guest) {
        return html`${sectionsNav("mine", null)} ${guestWarning()}`;
    }
    return html`${sectionsNav("mine", null)} ${statsLoadingTemplate(null, showsAchievements)}`;
}

export function renderStatsLanding(
    host: HTMLElement,
    state: StatsLandingState,
    showsAchievements: boolean,
): void {
    renderStatsPage(host, t("nav.stats"), landingTemplate(state, showsAchievements));
}

function playersListTemplate(state: PlayersListState, actions: PlayersListActions): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    return html`${sectionsNav("all", state.mode, state.length)} ${playersTemplate(state, actions)}`;
}

export function renderPlayersList(
    host: HTMLElement,
    state: PlayersListState,
    actions: PlayersListActions,
): void {
    renderStatsPage(host, t("stats.tab.all"), playersListTemplate(state, actions));
}

function opponentsFilter(
    shown: Opponents | null,
    games: number,
    select: (opponents: Opponents | null) => void,
): TemplateResult {
    const choices = [null, ...OPPONENTS].map((opponents) => ({
        label: t(opponents === null ? "stats.opponents.all" : OPPONENTS_TEXTS[opponents].label),
        press: () => {
            select(opponents);
        },
        pressed: opponents === shown,
    }));
    return html`<div class="stats-opponents">
        <span class="stats-opponents-label" aria-hidden="true">${t("stats.opponents.label")}</span>
        ${segmentsTemplate(choices, t("stats.opponents.label"))}
        <p class="stats-opponents-note" role="status">
            <span class="stats-value">${t("stats.games_count", { count: games })}</span>
            ${shown === null ? nothing : t(OPPONENTS_TEXTS[shown].note)}
        </p>
    </div>`;
}

function noGamesTemplate(
    own: boolean,
    length: LengthChoice,
    showAllGames: (() => void) | null,
): TemplateResult {
    if (length !== null && showAllGames !== null) {
        return html`<div class="lobby-empty lobby-empty--boxed">
            <p class="lobby-empty-title">${t(NO_GAMES_OF_LENGTH[length])}</p>
            <p class="lobby-empty-hint">
                <button
                    type="button"
                    class="lobby-empty-retry"
                    @click=${showAllGames}
                >
                    ${t("stats.show_all_lengths")}
                </button>
            </p>
        </div>`;
    }
    return own ? emptyTemplate("stats.empty_title") : emptyNote("stats.player.empty");
}

function emptyNote(title: MessageKey): TemplateResult {
    return html`<div class="lobby-empty lobby-empty--boxed">
        <p class="lobby-empty-title">${t(title)}</p>
    </div>`;
}

function shownStatsTemplate(
    { recentByLength, totals }: ShownStats,
    mode: GameMode,
    state: PlayerStatsState,
    view: PlayerStatsView,
): TemplateResult {
    return html`<div class="stats-recent-lengths">
            ${recentByLength.map((played) =>
                recentGamesBlock(played, mode, {
                    select: (size) => {
                        view.selectRecentSize(played.length, size);
                    },
                    size: state.recentSizes[played.length],
                }),
            )}
        </div>
        ${totalsTemplate(totals, mode)}`;
}

function cardTemplate(
    card: PlayerStatsCard,
    state: PlayerStatsState,
    view: PlayerStatsView,
): TemplateResult {
    const mode = shownMode(card, state.chosenMode);
    const { length, opponents } = state;
    const categories = categoriesOf(card, mode, length);
    const stats = statsOfOpponents(categories, opponents);
    const games = stats === null ? 0 : statsFigures(stats.totals).games;
    return html`<section class="lobby-section stats-category">
            <div class="stats-tools">${modeSwitchTemplate(mode, view.selectMode)}</div>
            ${card.isBot ? nothing : rankedBlock(card.ranks, mode)}
            ${cardTools(card.username, categories.length > 0, { length, mode }, view)}
            ${categories.length === 0 ? noGamesTemplate(isOwnPage(state, view.username), length, categoriesOf(card, mode, null).length === 0 ? null : view.showAllGames) : opponentsFilter(opponents, games, view.selectOpponents)}
            ${
                categories.length > 0 && stats === null
                    ? emptyNote("stats.opponents.empty")
                    : nothing
            }
            ${stats === null ? nothing : shownStatsTemplate(stats, mode, state, view)}
    </section>`;
}

function playerGamesUrl(username: string, { length, mode }: StatsChoice): string {
    return historyUrl({
        gameType: mode.gameType,
        length,
        player: username,
        playerExact: true,
        rankedOnly: false,
        scope: "all",
        tournamentOnly: false,
    });
}

const BOT_NAME = /^ai-/iu;

function playerHeader({
    isBot,
    medals,
    showsAchievements,
    username,
}: PlayerHeader): TemplateResult {
    return html`<div class="lobby-section-header stats-player-header">
        <h2>${username}</h2>
        ${isBot ? html`<small class="lobby-table-count">${t("stats.player.bot")}</small>` : nothing}
        ${
            showsAchievements && !BOT_NAME.test(username)
                ? html`<a class="stats-player-achievements" href=${playerAchievementsPath(username)}
                      >${medalsTemplate(medals)}<span>${t("stats.player.achievements")}</span></a
                  >`
                : nothing
        }
    </div>`;
}

function rankedGames({ avgPlace, games }: RankedGames): TemplateResult {
    return html`${t("stats.games_count", { count: games })}
        ${
            avgPlace === null
                ? nothing
                : html`<span class="stats-ranked-place"
                      >${t("stats.ranked.avg_place", { place: decimalText(avgPlace, 2) })}</span
                  >`
        }`;
}

function rankedGamesRow(label: MessageKey, games: RankedGames): TemplateResult {
    return html`<div class="stats-ranked-games">
        <dt>${t(label)}</dt>
        <dd class="stats-value">${rankedGames(games)}</dd>
    </div>`;
}

function rankedRecordTemplate(record: RankedRecord): TemplateResult {
    return html`<div class="stats-ranked-standing">${rankProgressTemplate(record)}</div>
        <dl class="stats-ranked-split">
            ${rankedGamesRow("stats.ranked.people", record.people)}
            ${rankedGamesRow("stats.ranked.solo", record.solo)}
        </dl>`;
}

function rankedBlock(ranks: readonly RankedRecord[], mode: GameMode): TemplateResult {
    const record = ranks.find(({ seats }) => seats === mode.seatCount);
    return html`<section class="stats-block stats-ranked">
        <div class="stats-ranked-heading">
            <h3>${t("ranked.title")}</h3>
            <span class="stats-ranked-season"
                >${hintedText(seasonName(), seasonHint())}</span
            >
        </div>
        ${
            record === undefined
                ? html`<p class="lobby-muted">${t("stats.ranked.empty")}</p>`
                : rankedRecordTemplate(record)
        }
    </section>`;
}

function loadingPanel(className: string): TemplateResult {
    return html`<div class="list-loading-card ${className}">
        <span class="list-loading-bar list-loading-bar--lead"></span>
        ${[1, 2, 3, 4].map(() => html`<span class="list-loading-bar list-loading-bar--body"></span>`)}
    </div>`;
}

function totalsLoadingPanels(): TemplateResult {
    return html`<div class="stats-overview">
            ${loadingPanel("stats-loading-panel")} ${loadingPanel("stats-loading-panel")}
        </div>
        ${loadingPanel("stats-loading-details")}`;
}

export function totalsLoadingTemplate(): TemplateResult {
    return html`<div class="list-loading list-loading--stats" role="status">
        <span class="lobby-visually-hidden">${t("common.loading")}</span>
        <div class="list-loading-items" aria-hidden="true">${totalsLoadingPanels()}</div>
    </div>`;
}

function statsLoadingTemplate(username: string | null, showsAchievements: boolean): TemplateResult {
    return html`${username === null ? nothing : playerHeader({ isBot: false, medals: null, showsAchievements, username })}
        <div class="list-loading list-loading--stats" role="status">
            <span class="lobby-visually-hidden">${t("common.loading")}</span>
            <div class="list-loading-items" aria-hidden="true">
                ${
                    username === null
                        ? html`<div class="lobby-section-header stats-player-header stats-loading-heading">
                              <span class="list-loading-bar list-loading-bar--lead"></span>
                              ${showsAchievements ? html`<span class="stats-player-achievements">${medalsTemplate(null)}</span>` : nothing}
                          </div>`
                        : nothing
                }
                <div class="stats-tools">
                    <span class="list-loading-bar stats-loading-switch"></span>
                </div>
                ${username !== null && BOT_NAME.test(username) ? nothing : loadingPanel("stats-loading-ranked")}
                <div class="stats-tools">
                    <span class="list-loading-bar stats-loading-length"></span>
                </div>
                <span class="list-loading-bar stats-loading-opponents"></span>
                ${loadingPanel("stats-loading-recent")}
                ${totalsLoadingPanels()}
            </div>
        </div>`;
}

export function playerNotFoundTemplate(): TemplateResult {
    return emptyNote("stats.player.not_found");
}

function playerStatsTemplate(state: PlayerStatsState, view: PlayerStatsView): TemplateResult {
    const { showsAchievements, username } = view;
    if (state.notFound) {
        return playerNotFoundTemplate();
    }
    const { card } = state;
    if (card === null) {
        return statsLoadingTemplate(username, showsAchievements);
    }
    return html`${playerHeader({ ...card, showsAchievements })}
        ${cardTemplate(card, state, view)}`;
}

function playerPageTemplate(state: PlayerStatsState, view: PlayerStatsView): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    const shown = state.card === null ? state.chosenMode : shownMode(state.card, state.chosenMode);
    return html`${sectionsNav(isOwnPage(state, view.username) ? "mine" : null, shown, state.length)} ${playerStatsTemplate(state, view)}`;
}

export function renderPlayerStats(
    host: HTMLElement,
    state: PlayerStatsState,
    view: PlayerStatsView,
): void {
    const title = isOwnPage(state, view.username) ? t("nav.stats") : view.username;
    renderStatsPage(host, title, playerPageTemplate(state, view));
}
