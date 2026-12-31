import { type TemplateResult, html, nothing, render } from "lit-html";

import { pageFailedView } from "@/app/page-failed";
import { type GameMode, type LengthChoice, gameModeOfType } from "@/game-modes";
import { type GamesListActions, gamesListTemplate, shownGamesText } from "@/history/games-list-ui";
import {
    type HistoryFilters,
    type HistoryPage,
    type HistoryScope,
    type HistoryState,
    hasNarrowingFilters,
    historyUrl,
} from "@/history/state";
import { type MessageKey, t, tParts } from "@/i18n";
import { lateLoadingLabel, listLoadingTemplate } from "@/list-loading";
import { lengthFilterTemplate, modeFilterTemplate } from "@/mode-switch";

export interface HistoryActions extends GamesListActions {
    readonly searchPlayer: (player: string) => void;
    readonly selectLength: (length: LengthChoice) => void;
    readonly selectMode: (mode: GameMode | null) => void;
    readonly toggleRanked: () => void;
    readonly toggleTournament: () => void;
}

const SCOPE_LABELS: Readonly<Record<HistoryScope, MessageKey>> = {
    all: "history.filter.all",
    mine: "history.filter.mine",
};

function emptyHistoryHint(): TemplateResult {
    const table = html`<a href="/">${t("history.empty_table")}</a>`;
    return html`<p class="lobby-empty-hint">${tParts("history.empty_hint", { table })}</p>`;
}

function scopeTabs(filters: HistoryFilters): TemplateResult {
    const scopes: readonly HistoryScope[] = ["mine", "all"];
    return html`<nav class="lobby-tabs" aria-label=${t("history.filter.scope_label")}>
        ${scopes.map(
            (scope) =>
                html`<a
                    href=${historyUrl({ ...filters, scope })}
                    aria-current=${filters.scope === scope ? "page" : nothing}
                    >${t(SCOPE_LABELS[scope])}</a
                >`,
        )}
    </nav>`;
}

function filterSwitch(label: MessageKey, isOn: boolean, toggle: () => void): TemplateResult {
    return html`<button
        type="button"
        class="games-switch"
        role="switch"
        aria-checked=${isOn ? "true" : "false"}
        @click=${toggle}
    >
        <span class="games-switch-track" aria-hidden="true"></span>${t(label)}
    </button>`;
}

function playerSearch(filters: HistoryFilters, actions: HistoryActions): TemplateResult {
    function submit(event: SubmitEvent): void {
        event.preventDefault();
        const form = event.currentTarget;
        const input = form instanceof HTMLFormElement ? form.elements.namedItem("player") : null;
        if (input instanceof HTMLInputElement) {
            actions.searchPlayer(input.value);
        }
    }
    return html`<form class="games-search" role="search" @submit=${submit}>
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.5" />
            <path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
        <input
            type="search"
            name="player"
            .value=${filters.player}
            placeholder=${t("history.filter.player")}
            aria-label=${t("history.filter.player")}
            autocomplete="off"
            enterkeyhint="search"
        />
    </form>`;
}

function filtersTemplate(filters: HistoryFilters, actions: HistoryActions): TemplateResult {
    return html`<div class="games-toolbar">
        ${scopeTabs(filters)}
        <div class="games-tools">
            ${modeFilterTemplate(gameModeOfType(filters.gameType), actions.selectMode)}
            ${lengthFilterTemplate(filters.length, actions.selectLength)}
            ${filterSwitch("history.filter.ranked", filters.rankedOnly, actions.toggleRanked)}
            ${filterSwitch("history.filter.tournament", filters.tournamentOnly, actions.toggleTournament)}
            ${playerSearch(filters, actions)}
        </div>
    </div>`;
}

function emptyTemplate(filters: HistoryFilters): TemplateResult {
    if (hasNarrowingFilters(filters)) {
        return html`<div class="lobby-empty lobby-empty--boxed">
            <p class="lobby-empty-title">${t("history.no_matches_title")}</p>
            <p class="lobby-empty-hint">
                <a href=${historyUrl({ gameType: null, length: null, player: "", playerExact: false, rankedOnly: false, scope: filters.scope, tournamentOnly: false })}
                    >${t("history.clear_filters")}</a
                >
            </p>
        </div>`;
    }
    return html`<div class="lobby-empty lobby-empty--boxed">
        <p class="lobby-empty-title">${t("history.empty_title")}</p>
        ${emptyHistoryHint()}
    </div>`;
}

function gamesTemplate(
    state: HistoryState,
    page: HistoryPage,
    actions: HistoryActions,
): TemplateResult {
    return page.games.length === 0
        ? emptyTemplate(state.filters)
        : gamesListTemplate(state, page, actions, page.filters.length);
}

function firstPageLoadingTemplate(fadingEmpty: HistoryPage | null): TemplateResult {
    return html`<div class="games-first-page">
        ${
            fadingEmpty === null
                ? nothing
                : html`<div class="games-fading-empty" inert>
                      ${emptyTemplate(fadingEmpty.filters)}
                  </div>`
        }
        ${listLoadingTemplate("cards", 4)}
    </div>`;
}

function countText(page: HistoryPage): string {
    if (hasNarrowingFilters(page.filters) && page.scopeTotal > 0) {
        return t("history.shown_of_total", { count: page.scopeTotal, shown: page.total });
    }
    return shownGamesText(page);
}

function isReplacingAnswer(state: HistoryState): boolean {
    return state.updating || state.fadingEmpty !== null;
}

function countTemplate(state: HistoryState): TemplateResult | typeof nothing {
    const page = state.page ?? state.fadingEmpty;
    if (page === null) {
        return nothing;
    }
    return html`<small class="lobby-table-count"
        >${lateLoadingLabel(countText(page), isReplacingAnswer(state))}</small
    >`;
}

function historyTemplate(state: HistoryState, actions: HistoryActions): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    const { page } = state;
    return html`<section class="lobby-section games-history" aria-busy=${isReplacingAnswer(state) ? "true" : "false"}>
        <div class="lobby-section-header">
            <h2>${t("history.recent_games")}</h2>
            ${countTemplate(state)}
        </div>
        ${filtersTemplate(state.filters, actions)}
        <div class="games-results" ?inert=${state.updating}>
            ${page ? gamesTemplate(state, page, actions) : firstPageLoadingTemplate(state.fadingEmpty)}
        </div>
    </section>`;
}

export function renderHistory(
    host: HTMLElement,
    state: HistoryState,
    actions: HistoryActions,
): void {
    document.title = t("page.title.with_page", { page: t("nav.games") });
    render(historyTemplate(state, actions), host);
}
