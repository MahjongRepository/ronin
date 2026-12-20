import { yakuName } from "@ronin/shared/yaku-names";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { pageFailedView } from "@/app/page-failed";
import { GAME_MODES, type GameMode } from "@/game-modes";
import { hintedText } from "@/hint";
import { type HistoryGameType, historyUrl } from "@/history/state";
import { type MessageKey, formatNumber, t, tParts } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import { playersListHref } from "@/stats/list-address";
import {
    PLAYER_FIGURES,
    type PlayerColumn,
    type PlayerFigure,
    type PlayerRow,
    type PlayerStatsCard,
    type PlayerStatsState,
    type PlayersListState,
    type PlayersPage,
    type PlayersSort,
    type StatsCategory,
    type StatsFigures,
    type YakuCount,
    categoryOfMode,
    isOwnCard,
    offeredModes,
    playerStatsPath,
    playersListPage,
    shownMode,
    statsFigures,
} from "@/stats/state";

export interface PlayersListActions {
    readonly selectMode: (mode: GameMode) => void;
    readonly sortPlayers: (column: PlayerColumn) => void;
    readonly toggleBots: () => void;
    readonly turnPlayersPage: (page: number) => void;
}

export interface StatsLandingState {
    guest: boolean;
    loadFailed: boolean;
}

type StatsSection = "all" | "mine";

interface ModeChoice {
    readonly modes: readonly GameMode[];
    readonly select: (mode: GameMode) => void;
    readonly shown: GameMode;
}

interface CardTexts {
    readonly empty: MessageKey;
    readonly footnote: MessageKey;
    readonly ownEmpty: MessageKey;
    readonly ownFootnote: MessageKey;
}

const CARD_TEXTS: Readonly<Record<GameMode["gameType"], CardTexts>> = {
    hanchan: {
        empty: "stats.player.empty",
        footnote: "stats.player.footnote",
        ownEmpty: "stats.empty_title",
        ownFootnote: "stats.footnote",
    },
    sanma_hanchan: {
        empty: "stats.player.empty_sanma",
        footnote: "stats.player.footnote_sanma",
        ownEmpty: "stats.empty_title_sanma",
        ownFootnote: "stats.footnote_sanma",
    },
};

interface SortHeader {
    readonly column: PlayerColumn;
    readonly label: MessageKey;
    readonly title?: MessageKey;
}

interface PlayerFigureColumn {
    readonly label: MessageKey;
    readonly text: (figures: StatsFigures) => string;
    readonly title: MessageKey;
}

const NO_VALUE = "—";
const DETAILS_COLUMNS = 3;
const PLAYERS_LOADING_ROWS = 8;

const SECTION_LINKS: readonly { href: () => string; label: MessageKey; section: StatsSection }[] = [
    { href: () => "/stats", label: "stats.tab.mine", section: "mine" },
    { href: playersListHref, label: "stats.tab.all", section: "all" },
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

const PLACE_LABELS: readonly MessageKey[] = [
    "stats.place.first",
    "stats.place.second",
    "stats.place.third",
    "stats.place.fourth",
];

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

function rankingBlock(figures: StatsFigures, seatCount: number): TemplateResult {
    return html`<section class="stats-block">
        <h4>${t("stats.ranking.title")}</h4>
        <dl class="stats-bars">
            ${PLACE_LABELS.slice(0, seatCount).map((label, index) => placeRow(label, figures.placeRates[index] ?? null))}
        </dl>
        <dl class="stats-rows stats-ranking-total">
            ${rateRow("stats.top_two_rate", percentText(figures.topTwoRate))}
        </dl>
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
    const rowCount = String(Math.ceil(rows.length / DETAILS_COLUMNS));
    return html`<section class="stats-block">
        ${titled ? html`<h4>${t("stats.details.title")}</h4>` : nothing}
        <dl class="stats-details" style=${styleMap({ "--stats-details-rows": rowCount })}>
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

function modeButton(mode: GameMode, { select, shown }: ModeChoice): TemplateResult {
    return html`<button
        type="button"
        aria-pressed=${mode === shown ? "true" : "false"}
        @click=${() => {
            select(mode);
        }}
    >
        ${t(mode.labelKey)}
    </button>`;
}

function gameTypeSwitch(
    choice: ModeChoice,
    comingSoon: TemplateResult | typeof nothing = nothing,
): TemplateResult {
    return html`<div class="stats-game-types" role="group" aria-label=${t("stats.game_type.label")}>
        ${choice.modes.map((mode) => modeButton(mode, choice))} ${comingSoon}
    </div>`;
}

function cardSwitch(choice: ModeChoice): TemplateResult {
    return gameTypeSwitch(
        choice,
        html`<button type="button" disabled>
            ${t("game_type.tonpusen")}
            <span class="stats-soon">${t("stats.game_type.soon")}</span>
        </button>`,
    );
}

function categoryTemplate(category: StatsCategory, choice: ModeChoice): TemplateResult {
    const figures = statsFigures(category);
    return html`<section class="lobby-section stats-category">
        <div class="lobby-section-header stats-category-header">
            ${cardSwitch(choice)}
            <small class="lobby-table-count">${t("stats.games_count", { count: figures.games })}</small>
        </div>
        <section class="stats-group">
            <div class="stats-overview">${rankingBlock(figures, choice.shown.seatCount)} ${winsBlock(figures)}</div>
            ${detailsBlock(overviewDetails(figures), true)}
        </section>
        ${groupSection("stats.section.riichi", detailsBlock(riichiDetails(figures)))}
        ${groupSection("stats.section.calls", detailsBlock(callsDetails(figures)))}
        ${groupSection(
            "stats.section.value",
            html`${detailsBlock(valueDetails(figures))} ${yakuBlock(category.yaku)}`,
        )}
    </section>`;
}

function guestTemplate(): TemplateResult {
    const next = new URLSearchParams({ next: window.location.pathname + window.location.search });
    const register = html`<a href="/register?${next.toString()}">${t("stats.guest_register_link")}</a>`;
    return html`<div class="lobby-empty lobby-empty--boxed">
        <p class="lobby-empty-title">${t("stats.guest_title")}</p>
        <p class="lobby-empty-hint">${tParts("stats.guest_hint", { register })}</p>
    </div>`;
}

function emptyTemplate(title: MessageKey): TemplateResult {
    const table = html`<a href="/">${t("stats.empty_table")}</a>`;
    return html`<div class="lobby-empty lobby-empty--boxed">
        <p class="lobby-empty-title">${t(title)}</p>
        <p class="lobby-empty-hint">${tParts("stats.empty_hint", { table })}</p>
    </div>`;
}

function sectionsNav(current: StatsSection | null): TemplateResult {
    return html`<nav class="lobby-tabs stats-tabs" aria-label=${t("nav.stats")}>
        ${SECTION_LINKS.map(
            ({ href, label, section }) =>
                html`<a href=${href()} aria-current=${section === current ? "page" : nothing}>
                    ${t(label)}
                </a>`,
        )}
    </nav>`;
}

function sortHeader(
    { column, label, title }: SortHeader,
    sort: PlayersSort,
    onSort: (column: PlayerColumn) => void,
): TemplateResult {
    const order = sort.descending ? "descending" : "ascending";
    return html`<th scope="col" aria-sort=${sort.column === column ? order : nothing}>
        <button
            type="button"
            class="stats-sort"
            title=${title === undefined ? nothing : t(title)}
            @click=${() => {
                onSort(column);
            }}
        >
            ${t(label)}
        </button>
    </th>`;
}

function playerRowTemplate(row: PlayerRow, place: number, state: PlayersListState): TemplateResult {
    return html`<tr class=${row.username === state.username ? "stats-players-own" : ""}>
        <td class="stats-players-rank">${formatNumber(place)}</td>
        <th scope="row" class="stats-players-name">
            <a href=${playerStatsPath(row.username, state.mode)}>${row.username}</a>
        </th>
        ${PLAYER_FIGURES.map(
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
    const sort = state.playersSort;
    return html`<div class="stats-players-scroll">
        <table class="stats-players">
            <thead>
                <tr>
                    <th scope="col" class="stats-players-rank">${t("stats.players.rank")}</th>
                    ${sortHeader({ column: "username", label: "stats.players.column.username" }, sort, onSort)}
                    ${PLAYER_FIGURES.map((figure) =>
                        sortHeader(
                            { column: figure, ...PLAYER_FIGURE_COLUMNS[figure] },
                            sort,
                            onSort,
                        ),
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

function botsSwitch(state: PlayersListState, toggleBots: () => void): TemplateResult {
    return html`<button
        type="button"
        class="games-switch stats-bots-switch"
        role="switch"
        aria-checked=${state.showBots ? "true" : "false"}
        @click=${toggleBots}
    >
        <span class="games-switch-track" aria-hidden="true"></span>${t("stats.players.show_bots")}
    </button>`;
}

function playersTools(state: PlayersListState, actions: PlayersListActions): TemplateResult {
    const choice = { modes: GAME_MODES, select: actions.selectMode, shown: state.mode };
    return html`<div class="stats-players-tools">
        ${gameTypeSwitch(choice)} ${botsSwitch(state, actions.toggleBots)}
    </div>`;
}

function playersTemplate(state: PlayersListState, actions: PlayersListActions): TemplateResult {
    const { players } = state;
    if (players === null) {
        return html`<section class="lobby-section stats-category">
            ${playersTools(state, actions)}
            ${listLoadingTemplate("rows", PLAYERS_LOADING_ROWS)}
        </section>`;
    }
    const page = playersListPage(state, players);
    return html`<section class="lobby-section stats-category">
        ${playersTools(state, actions)}
        ${
            page.total === 0
                ? html`<p class="lobby-muted">${t("stats.players.empty")}</p>`
                : html`${playersTable(page, state, actions.sortPlayers)}
                  ${pagerTemplate(page, actions.turnPlayersPage)}`
        }
    </section>`;
}

function renderStatsPage(host: HTMLElement, title: string, content: TemplateResult): void {
    document.title = t("page.title.with_page", { page: title });
    render(html`<div class="stats-page">${content}</div>`, host);
}

function landingTemplate(state: StatsLandingState): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    if (state.guest) {
        return html`${sectionsNav("mine")} ${guestTemplate()}`;
    }
    return html`${sectionsNav("mine")} ${statsLoadingTemplate(null)}`;
}

export function renderStatsLanding(host: HTMLElement, state: StatsLandingState): void {
    renderStatsPage(host, t("nav.stats"), landingTemplate(state));
}

function playersListTemplate(state: PlayersListState, actions: PlayersListActions): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    return html`${sectionsNav("all")} ${playersTemplate(state, actions)}`;
}

export function renderPlayersList(
    host: HTMLElement,
    state: PlayersListState,
    actions: PlayersListActions,
): void {
    renderStatsPage(host, t("stats.tab.all"), playersListTemplate(state, actions));
}

function emptyCategoryTemplate(empty: TemplateResult, choice: ModeChoice): TemplateResult {
    if (choice.modes.length === 1) {
        return empty;
    }
    return html`<section class="lobby-section stats-category">
        <div class="lobby-section-header stats-category-header">${cardSwitch(choice)}</div>
        ${empty}
    </section>`;
}

function cardTemplate(card: PlayerStatsCard, choice: ModeChoice, own: boolean): TemplateResult {
    const texts = CARD_TEXTS[choice.shown.gameType];
    const category = categoryOfMode(card, choice.shown);
    if (category === undefined) {
        const empty = own
            ? emptyTemplate(texts.ownEmpty)
            : html`<p class="lobby-muted">${t(texts.empty)}</p>`;
        return emptyCategoryTemplate(empty, choice);
    }
    return html`${categoryTemplate(category, choice)}
        <p class="stats-footnote">${t(own ? texts.ownFootnote : texts.footnote)}</p>`;
}

function playerGamesUrl(username: string, gameType: HistoryGameType | null): string {
    return historyUrl({
        gameType,
        player: username,
        playerExact: true,
        scope: "all",
        tournamentOnly: false,
    });
}

function playerHeader(
    username: string,
    isBot: boolean,
    gameType: HistoryGameType | null = null,
): TemplateResult {
    return html`<div class="lobby-section-header stats-player-header">
        <h2>${username}</h2>
        ${isBot ? html`<small class="lobby-table-count">${t("stats.player.bot")}</small>` : nothing}
        <a class="stats-player-games" href=${playerGamesUrl(username, gameType)}>${t("stats.player.games")}</a>
    </div>`;
}

function loadingPanel(className: string): TemplateResult {
    return html`<div class="list-loading-card ${className}">
        <span class="list-loading-bar list-loading-bar--lead"></span>
        ${[1, 2, 3, 4].map(() => html`<span class="list-loading-bar list-loading-bar--body"></span>`)}
    </div>`;
}

function statsLoadingTemplate(username: string | null): TemplateResult {
    return html`${username === null ? nothing : playerHeader(username, false)}
        <div class="list-loading list-loading--stats" role="status">
            <span class="lobby-visually-hidden">${t("common.loading")}</span>
            <div class="list-loading-items" aria-hidden="true">
                ${
                    username === null
                        ? html`<div class="lobby-section-header stats-player-header stats-loading-heading">
                              <span class="list-loading-bar list-loading-bar--lead"></span>
                          </div>`
                        : nothing
                }
                <div class="lobby-section-header stats-category-header">
                    <span class="list-loading-bar stats-loading-switch"></span>
                </div>
                <div class="stats-overview">
                    ${loadingPanel("stats-loading-panel")} ${loadingPanel("stats-loading-panel")}
                </div>
                ${loadingPanel("stats-loading-details")}
            </div>
        </div>`;
}

function playerStatsTemplate(
    state: PlayerStatsState,
    username: string,
    select: (mode: GameMode) => void,
): TemplateResult {
    if (state.notFound) {
        return html`<div class="lobby-empty lobby-empty--boxed">
            <p class="lobby-empty-title">${t("stats.player.not_found")}</p>
        </div>`;
    }
    const { card } = state;
    if (card === null) {
        return statsLoadingTemplate(username);
    }
    const modes = offeredModes(card);
    const shown = shownMode(card, modes, state.chosenMode);
    const gameType = modes.length === 1 ? null : shown.gameType;
    return html`${playerHeader(card.username, card.isBot, gameType)}
    ${cardTemplate(card, { modes, select, shown }, isOwnCard(state))}`;
}

function playerPageTemplate(
    state: PlayerStatsState,
    username: string,
    select: (mode: GameMode) => void,
): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    return html`${sectionsNav(isOwnCard(state) ? "mine" : null)} ${playerStatsTemplate(state, username, select)}`;
}

export function renderPlayerStats(
    host: HTMLElement,
    state: PlayerStatsState,
    username: string,
    selectMode: (mode: GameMode) => void,
): void {
    const title = isOwnCard(state) ? t("nav.stats") : username;
    renderStatsPage(host, title, playerPageTemplate(state, username, selectMode));
}
