import { type TemplateResult, html, nothing, render } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";

import { pageFailedView } from "@/app/page-failed";
import { formatDuration } from "@/format-duration";
import { type GameMode, gameModeOfType } from "@/game-modes";
import { gameTypeNameKey } from "@/game-types";
import { type CopyOutcome } from "@/games-history";
import {
    type CopyStatus,
    type HistoryFilters,
    type HistoryGame,
    type HistoryPage,
    type HistoryPlayer,
    type HistoryScope,
    type HistoryState,
    type HistoryTournament,
    hasNarrowingFilters,
    historyUrl,
} from "@/history/state";
import { type MessageKey, formatDateTime, formatNumber, t, tParts } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import { modeFilterTemplate } from "@/mode-switch";
import { statsPathOfPlayer } from "@/stats/state";

const COPY_STATUS_TEXT: Readonly<Record<CopyOutcome, MessageKey>> = {
    copied: "history.copy.copied",
    failed: "history.copy.failed",
};

function finalScoreClass(finalScore: number): string {
    if (finalScore > 0) {
        return "games-pts games-pts--positive";
    }
    return finalScore < 0 ? "games-pts games-pts--negative" : "games-pts";
}

function finalScoreText(finalScore: number): string {
    const text = formatNumber(finalScore, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
    return finalScore > 0 ? `+${text}` : text;
}

function standingClass(player: HistoryPlayer): string {
    return `games-standing${player.isWinner ? " games-standing--winner" : ""}${
        player.isViewer ? " games-standing--me" : ""
    }`;
}

function playerNameTemplate(name: string, mode: GameMode | null): TemplateResult {
    const statsPath = statsPathOfPlayer(name, mode);
    return statsPath === null
        ? html`<span class="games-name">${name}</span>`
        : html`<span class="games-name"><a href=${statsPath}>${name}</a></span>`;
}

function standingTemplate(
    player: HistoryPlayer,
    rank: number,
    mode: GameMode | null,
): TemplateResult {
    return html`<div class=${standingClass(player)}>
        <span class="games-rank">${rank}</span>
        ${playerNameTemplate(player.name, mode)}
        ${player.isViewer ? html`<span class="games-you">${t("history.you")}</span>` : nothing}
        ${
            player.score === null
                ? nothing
                : html`<span class="games-score" title=${t("history.legend.points")}
                      >${formatNumber(player.score)}</span
                  >`
        }
        ${
            player.finalScore === null
                ? nothing
                : html`<span
                      class=${finalScoreClass(player.finalScore)}
                      title=${t("history.legend.result")}
                      >${finalScoreText(player.finalScore)}</span
                  >`
        }
    </div>`;
}

function gameTypeLabel(game: HistoryGame, number: number): TemplateResult | typeof nothing {
    const nameKey = gameTypeNameKey(game.gameType);
    if (nameKey === null) {
        return nothing;
    }
    return html`<span class="games-wind" aria-hidden="true">${game.wind ?? ""}</span>
        <span class="games-type" id="games-type-${number}">${t(nameKey)}</span>`;
}

function metaTemplate(game: HistoryGame, copyOutcome: CopyOutcome | null): TemplateResult {
    return html`<div class="games-meta">
        <span class="games-copy-status" role="status" data-outcome=${copyOutcome ?? nothing}
            >${copyOutcome === null ? nothing : t(COPY_STATUS_TEXT[copyOutcome])}</span
        >
        ${
            game.durationSeconds === null
                ? nothing
                : html`<span class="games-meta-tag">${formatDuration(game.durationSeconds)}</span>`
        }
        ${
            game.numRoundsPlayed
                ? html`<span class="games-meta-tag"
                      >${t("history.rounds", { count: game.numRoundsPlayed })}</span
                  >`
                : nothing
        }
    </div>`;
}

function aiReviewButton(copyLog: () => void): TemplateResult {
    return html`<button
        class="games-copy-btn"
        title=${t("history.copy_ai_review")}
        aria-label=${t("history.copy_ai_review")}
        type="button"
        @click=${copyLog}
    >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect
                x="5.5"
                y="5.5"
                width="9"
                height="9"
                rx="1.5"
                stroke="currentColor"
                stroke-width="1.5"
            />
            <path
                d="M11 1.5H3A1.5 1.5 0 0 0 1.5 3v8"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
            />
        </svg>
    </button>`;
}

function actionsTemplate(
    game: HistoryGame,
    number: number,
    actions: HistoryActions,
): TemplateResult {
    const { aiReviewUrl } = game;
    return html`<div class="games-card-actions">
        ${
            aiReviewUrl === null
                ? nothing
                : aiReviewButton(() => {
                      actions.copyLog(aiReviewUrl, game.gameId);
                  })
        }
        <a
            class="games-card-link"
            href=${game.viewerReplayUrl}
            id="games-replay-${number}"
            aria-labelledby="games-replay-${number} games-type-${number} games-time-${number}"
            >${t("history.view_replay")}</a
        >
    </div>`;
}

export interface HistoryActions {
    readonly copyLog: (aiReviewUrl: string, gameId: string) => void;
    readonly loadMore: () => void;
    readonly searchPlayer: (player: string) => void;
    readonly selectMode: (mode: GameMode | null) => void;
    readonly toggleTournament: () => void;
}

const SCOPE_LABELS: Readonly<Record<HistoryScope, MessageKey>> = {
    all: "history.filter.all",
    mine: "history.filter.mine",
};

function tournamentTemplate(tournament: HistoryTournament | null): TemplateResult | typeof nothing {
    if (tournament === null) {
        return nothing;
    }
    return html`<p class="games-tournament">
        <span class="lobby-visually-hidden">${t("history.tournament")}</span>
        <a
            class="games-tournament-link"
            href=${tournament.url}
            title=${t("history.tournament_title", { name: tournament.name })}
            >${tournament.name}</a
        >
    </p>`;
}

function gameCard(
    game: HistoryGame,
    index: number,
    copyStatus: CopyStatus | null,
    actions: HistoryActions,
): TemplateResult {
    const number = index + 1;
    const copyOutcome = copyStatus?.gameId === game.gameId ? copyStatus.outcome : null;
    return html`<article class="games-card">
        <header class="games-card-header">
            <div class="games-card-label">${gameTypeLabel(game, number)}</div>
            <time
                class="games-time"
                id="games-time-${number}"
                datetime=${game.startedAt.toISOString()}
                >${formatDateTime(game.startedAt)}</time
            >
        </header>

        <div class="games-standings">
            <div class="games-standings-head">
                ${tournamentTemplate(game.tournament)}
                <div class="games-standings-legend" aria-hidden="true">
                    <span>${t("history.legend.points")}</span>
                    <span>${t("history.legend.result")}</span>
                </div>
            </div>
            ${game.players.map((player, rank) =>
                standingTemplate(player, rank + 1, gameModeOfType(game.gameType)),
            )}
        </div>

        <footer class="games-card-footer">
            ${metaTemplate(game, copyOutcome)} ${actionsTemplate(game, number, actions)}
        </footer>
    </article>`;
}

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

function tournamentSwitch(filters: HistoryFilters, actions: HistoryActions): TemplateResult {
    return html`<button
        type="button"
        class="games-switch"
        role="switch"
        aria-checked=${filters.tournamentOnly ? "true" : "false"}
        @click=${actions.toggleTournament}
    >
        <span class="games-switch-track" aria-hidden="true"></span>${t("history.filter.tournament")}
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
            ${tournamentSwitch(filters, actions)} ${playerSearch(filters, actions)}
        </div>
    </div>`;
}

function emptyTemplate(filters: HistoryFilters): TemplateResult {
    if (hasNarrowingFilters(filters)) {
        return html`<div class="lobby-empty lobby-empty--boxed">
            <p class="lobby-empty-title">${t("history.no_matches_title")}</p>
            <p class="lobby-empty-hint">
                <a href=${historyUrl({ gameType: null, player: "", playerExact: false, scope: filters.scope, tournamentOnly: false })}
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

function lateLoadingLabel(label: string, isLoading: boolean): TemplateResult {
    return html`<span class="late-loading${isLoading ? " late-loading--on" : ""}"
        ><span class="late-loading-label">${label}</span>${
            isLoading
                ? html`<span class="late-loading-text">${t("common.loading")}</span>`
                : nothing
        }</span
    >`;
}

function moreGamesTemplate(
    state: HistoryState,
    page: HistoryPage,
    actions: HistoryActions,
): TemplateResult | typeof nothing {
    if (page.nextBefore === null) {
        return nothing;
    }
    const isLoading = state.moreGames === "loading";
    return html`<div class="games-more">
        <button
            type="button"
            class="secondary"
            aria-busy=${isLoading ? "true" : "false"}
            ?disabled=${isLoading}
            @click=${actions.loadMore}
        >
            ${lateLoadingLabel(t("history.more_games"), isLoading)}
        </button>
        ${
            state.moreGames === "failed"
                ? html`<p class="games-more-failed" role="alert">${t("history.more_failed")}</p>`
                : nothing
        }
    </div>`;
}

function gamesTemplate(
    state: HistoryState,
    page: HistoryPage,
    actions: HistoryActions,
): TemplateResult {
    if (page.games.length === 0) {
        return emptyTemplate(state.filters);
    }
    return html`<div class="games-list">
            ${repeat(
                page.games,
                (game) => game.gameId,
                (game, index) => gameCard(game, index, state.copyStatus, actions),
            )}
        </div>
        ${moreGamesTemplate(state, page, actions)}`;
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
    return page.nextBefore === null
        ? t("history.total_count", { count: page.games.length })
        : t("history.shown_of_total", { count: page.total, shown: page.games.length });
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
