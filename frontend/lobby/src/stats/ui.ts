import { yakuName } from "@ronin/shared/yaku-names";
import { type TemplateResult, html, render } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { pageFailedView } from "@/app/page-failed";
import { gameTypeNameKey } from "@/game-types";
import { type MessageKey, formatNumber, t, tParts } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import {
    STATS_TABS,
    type StatsCategory,
    type StatsFigures,
    type StatsState,
    type StatsTab,
    type YakuCount,
    statsFigures,
} from "@/stats/state";

const NO_VALUE = "—";
const DETAILS_COLUMNS = 3;

const TAB_LABELS: Record<StatsTab, MessageKey> = {
    calls: "stats.tab.calls",
    overview: "stats.tab.overview",
    riichi: "stats.tab.riichi",
    value: "stats.tab.value",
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

function rateRow(label: MessageKey, value: string): TemplateResult {
    return html`<div class="stats-row">
        <dt>${t(label)}</dt>
        <dd class="stats-value">${value}</dd>
    </div>`;
}

function rankingBlock(figures: StatsFigures): TemplateResult {
    return html`<section class="stats-block">
        <h3>${t("stats.ranking.title")}</h3>
        <dl class="stats-bars">
            ${PLACE_LABELS.map((label, index) => placeRow(label, figures.placeRates[index] ?? null))}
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
            <h3>${t("stats.wins.title")}</h3>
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

function detailsBlock(rows: readonly TemplateResult[]): TemplateResult {
    const rowCount = String(Math.ceil(rows.length / DETAILS_COLUMNS));
    return html`<section class="stats-block">
        <h3>${t("stats.details.title")}</h3>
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
        <h3>${t("stats.yaku.title")}</h3>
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

function categoryName(gameType: string): string {
    const nameKey = gameTypeNameKey(gameType);
    return nameKey === null ? gameType : t(nameKey);
}

function tabContent(tab: StatsTab, category: StatsCategory, figures: StatsFigures): TemplateResult {
    switch (tab) {
        case "overview": {
            return html`<div class="stats-overview">${rankingBlock(figures)} ${winsBlock(figures)}</div>
                ${detailsBlock(overviewDetails(figures))}`;
        }
        case "riichi": {
            return detailsBlock(riichiDetails(figures));
        }
        case "calls": {
            return detailsBlock(callsDetails(figures));
        }
        case "value": {
            return html`${detailsBlock(valueDetails(figures))} ${yakuBlock(category.yaku)}`;
        }
    }
}

function categoryTemplate(tab: StatsTab, category: StatsCategory): TemplateResult {
    const figures = statsFigures(category);
    return html`<section class="lobby-section stats-category">
        <div class="lobby-section-header">
            <h2>${categoryName(category.gameType)}</h2>
            <small class="lobby-table-count">${t("stats.games_count", { count: figures.games })}</small>
        </div>
        ${tabContent(tab, category, figures)}
    </section>`;
}

function guestTemplate(): TemplateResult {
    const register = html`<a href="/register">${t("stats.guest_register_link")}</a>`;
    return html`<div class="lobby-empty lobby-empty--boxed">
        <p class="lobby-empty-title">${t("stats.guest_title")}</p>
        <p class="lobby-empty-hint">${tParts("stats.guest_hint", { register })}</p>
    </div>`;
}

function emptyTemplate(): TemplateResult {
    const table = html`<a href="/">${t("stats.empty_table")}</a>`;
    return html`<div class="lobby-empty lobby-empty--boxed">
        <p class="lobby-empty-title">${t("stats.empty_title")}</p>
        <p class="lobby-empty-hint">${tParts("stats.empty_hint", { table })}</p>
    </div>`;
}

function tabsTemplate(current: StatsTab, onTab: (tab: StatsTab) => void): TemplateResult {
    return html`<div class="lobby-tabs stats-tabs" role="tablist" aria-label=${t("nav.stats")}>
        ${STATS_TABS.map(
            (tab) =>
                html`<button
                    type="button"
                    role="tab"
                    id="stats-tab-${tab}"
                    aria-controls="stats-panel"
                    aria-selected=${tab === current ? "true" : "false"}
                    @click=${() => onTab(tab)}
                >
                    ${t(TAB_LABELS[tab])}
                </button>`,
        )}
    </div>`;
}

function categoriesTemplate(
    categories: readonly StatsCategory[],
    current: StatsTab,
    onTab: (tab: StatsTab) => void,
): TemplateResult {
    if (categories.length === 0) {
        return emptyTemplate();
    }
    return html`${tabsTemplate(current, onTab)}
        <div
            class="stats-panel"
            id="stats-panel"
            role="tabpanel"
            tabindex="0"
            aria-labelledby="stats-tab-${current}"
        >
            ${categories.map((category) => categoryTemplate(current, category))}
            <p class="stats-footnote">${t("stats.footnote")}</p>
        </div>`;
}

function statsTemplate(state: StatsState, onTab: (tab: StatsTab) => void): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    if (state.guest) {
        return guestTemplate();
    }
    if (state.categories === null) {
        return listLoadingTemplate("cards", 2);
    }
    return categoriesTemplate(state.categories, state.tab, onTab);
}

export function renderStats(
    host: HTMLElement,
    state: StatsState,
    onTab: (tab: StatsTab) => void,
): void {
    document.title = t("page.title.with_page", { page: t("nav.stats") });
    render(html`<div class="stats-page">${statsTemplate(state, onTab)}</div>`, host);
}
