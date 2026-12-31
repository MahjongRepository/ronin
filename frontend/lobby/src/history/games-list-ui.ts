import { type TemplateResult, html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";

import { formatDuration } from "@/format-duration";
import { type GameMode, type LengthChoice, gameModeOfType } from "@/game-modes";
import { gameTypeNameKey } from "@/game-types";
import { type CopyOutcome } from "@/games-history";
import { finalScoreText } from "@/history/final-score";
import {
    type CopyStatus,
    type GamesListState,
    type GamesPage,
    type HistoryGame,
    type HistoryPlayer,
    type HistoryTournament,
} from "@/history/state";
import { type MessageKey, formatDateTime, formatNumber, reportI18nError, t } from "@/i18n";
import { lateLoadingLabel } from "@/list-loading";
import { rankedBadge } from "@/ranked-badge";
import { statsPathOfPlayer } from "@/stats/state";
import { turboBadge } from "@/turbo-badge";

const END_REASON_COMPLETED = "completed";

const UNRANKED_OUTCOME_LABELS: ReadonlyMap<string, MessageKey> = new Map([
    ["abandoned", "history.outcome.abandoned"],
    ["error", "history.outcome.error"],
]);

export interface GamesListActions {
    readonly copyLog: (aiReviewUrl: string, gameId: string) => void;
    readonly loadMore: () => void;
}

interface ShownList {
    readonly copyStatus: CopyStatus | null;
    readonly length: LengthChoice;
}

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

function standingClass(player: HistoryPlayer): string {
    return `games-standing${player.isWinner ? " games-standing--winner" : ""}${
        player.isViewer ? " games-standing--me" : ""
    }`;
}

function playerNameTemplate(
    name: string,
    mode: GameMode | null,
    length: LengthChoice,
): TemplateResult {
    const statsPath = statsPathOfPlayer(name, mode, length);
    return statsPath === null
        ? html`<span class="games-name">${name}</span>`
        : html`<span class="games-name"><a href=${statsPath}>${name}</a></span>`;
}

function standingTemplate(
    player: HistoryPlayer,
    rank: number | null,
    mode: GameMode | null,
    length: LengthChoice,
): TemplateResult {
    return html`<div class=${standingClass(player)}>
        <span class="games-rank">${rank ?? nothing}</span>
        ${playerNameTemplate(player.name, mode, length)}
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

function outcomeTemplate(endReason: string): TemplateResult {
    const label = UNRANKED_OUTCOME_LABELS.get(endReason);
    if (label === undefined) {
        reportI18nError(`history.outcome.${endReason}`, "unknown game end reason");
    }
    return html`<span class="games-outcome">${t(label ?? "history.outcome.unknown")}</span>`;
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
    actions: GamesListActions,
): TemplateResult {
    return html`<div class="games-card-actions">
        ${aiReviewButton(() => {
            actions.copyLog(game.aiReviewUrl, game.gameId);
        })}
        <a
            class="games-card-link"
            href=${game.viewerReplayUrl}
            id="games-replay-${number}"
            aria-labelledby="games-replay-${number} games-type-${number} games-time-${number}"
            >${t("history.view_replay")}</a
        >
    </div>`;
}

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

function standingsLegend(): TemplateResult {
    return html`<div class="games-standings-legend" aria-hidden="true">
        <span>${t("history.legend.points")}</span>
        <span>${t("history.legend.result")}</span>
    </div>`;
}

function gameCard(
    game: HistoryGame,
    index: number,
    { copyStatus, length }: ShownList,
    actions: GamesListActions,
): TemplateResult {
    const number = index + 1;
    const isRanked = game.endReason === END_REASON_COMPLETED;
    const copyOutcome = copyStatus?.gameId === game.gameId ? copyStatus.outcome : null;
    return html`<article class="games-card">
        <header class="games-card-header">
            <div class="games-card-label">${gameTypeLabel(game, number)}${game.isRanked ? rankedBadge() : nothing}${game.isTurbo ? turboBadge() : nothing}</div>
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
                ${isRanked ? standingsLegend() : nothing}
            </div>
            ${game.players.map((player) =>
                standingTemplate(
                    player,
                    isRanked ? player.place : null,
                    gameModeOfType(game.gameType),
                    length,
                ),
            )}
        </div>

        <footer class="games-card-footer">
            ${metaTemplate(game, copyOutcome)}
            ${isRanked ? actionsTemplate(game, number, actions) : outcomeTemplate(game.endReason)}
        </footer>
    </article>`;
}

function moreGamesTemplate(
    list: GamesListState,
    page: GamesPage,
    actions: GamesListActions,
): TemplateResult | typeof nothing {
    if (page.nextBefore === null) {
        return nothing;
    }
    const isLoading = list.moreGames === "loading";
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
            list.moreGames === "failed"
                ? html`<p class="games-more-failed" role="alert">${t("history.more_failed")}</p>`
                : nothing
        }
    </div>`;
}

export function gamesListTemplate(
    list: GamesListState,
    page: GamesPage,
    actions: GamesListActions,
    length: LengthChoice = null,
): TemplateResult {
    const shown = { copyStatus: list.copyStatus, length };
    return html`<div class="games-list">
            ${repeat(
                page.games,
                (game) => game.gameId,
                (game, index) => gameCard(game, index, shown, actions),
            )}
        </div>
        ${moreGamesTemplate(list, page, actions)}`;
}

export function shownGamesText(page: GamesPage): string {
    return page.nextBefore === null
        ? t("history.total_count", { count: page.games.length })
        : t("history.shown_of_total", { count: page.total, shown: page.games.length });
}
