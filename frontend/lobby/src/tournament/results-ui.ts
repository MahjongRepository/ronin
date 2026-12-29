import { type TemplateResult, html, nothing } from "lit-html";

import { FOUR_PLAYER } from "@/game-modes";
import { finalScoreText } from "@/history/final-score";
import { formatNumber, t } from "@/i18n";
import { listLoadingTemplate, loadFailedTemplate } from "@/list-loading";
import { type SortHeader, sortHeader } from "@/sort-header";
import { statsPathOfPlayer } from "@/stats/state";
import {
    type PlayerResult,
    type ResultsColumn,
    type TournamentResults,
    sortedResults,
} from "@/tournament/results";

const LOADING_ROWS = 8;

const COLUMNS: readonly SortHeader<ResultsColumn>[] = [
    { column: "place", label: "tournament.results.place" },
    { column: "name", label: "tournament.results.player" },
    { column: "games", label: "tournament.results.games" },
    {
        column: "score",
        label: "tournament.results.points",
        title: "tournament.results.points_hint",
    },
    {
        column: "finalScore",
        label: "tournament.results.result",
        title: "tournament.results.result_hint",
    },
];

export interface ResultsActions {
    readonly refreshResults: () => void;
    readonly sortResults: (column: ResultsColumn) => void;
}

function resultClass(finalScore: number): string {
    if (finalScore === 0) {
        return "tournament-result";
    }
    return `tournament-result tournament-result--${finalScore > 0 ? "positive" : "negative"}`;
}

function nameTemplate({ isBot, name }: PlayerResult): TemplateResult | string {
    if (isBot) {
        return html`${name} <small class="ranking-bot">${t("stats.player.bot")}</small>`;
    }
    const statsPath = statsPathOfPlayer(name, FOUR_PLAYER);
    return statsPath === null ? name : html`<a href=${statsPath}>${name}</a>`;
}

function playerTemplate(player: PlayerResult): TemplateResult {
    return html`<tr class=${player.isViewer ? "ranking-own" : ""}>
        <td class="ranking-place">${formatNumber(player.place)}</td>
        <th scope="row" class="ranking-name">${nameTemplate(player)}</th>
        <td>${formatNumber(player.games)}</td>
        <td>${formatNumber(player.score)}</td>
        <td class=${resultClass(player.finalScore)}>${finalScoreText(player.finalScore)}</td>
    </tr>`;
}

function tableTemplate(
    players: readonly PlayerResult[],
    { sort }: TournamentResults,
    onSort: (column: ResultsColumn) => void,
): TemplateResult {
    return html`<div class="ranking-scroll">
        <table class="ranking">
            <thead>
                <tr>${COLUMNS.map((column) => sortHeader(column, { ...sort, onSort }))}</tr>
            </thead>
            <tbody>${sortedResults(players, sort).map(playerTemplate)}</tbody>
        </table>
    </div>`;
}

function bodyTemplate(
    results: TournamentResults,
    actions: ResultsActions,
): TemplateResult | typeof nothing {
    const { loadFailed, players } = results;
    if (players === null) {
        return loadFailed ? nothing : listLoadingTemplate("compact-rows", LOADING_ROWS);
    }
    if (players.length === 0) {
        return loadFailed
            ? nothing
            : html`<div class="lobby-empty lobby-empty--boxed">
                  <p class="lobby-empty-title">${t("tournament.results.empty")}</p>
              </div>`;
    }
    return tableTemplate(players, results, actions.sortResults);
}

export function resultsTemplate(
    results: TournamentResults,
    actions: ResultsActions,
): TemplateResult {
    return html`
        ${
            results.loadFailed
                ? loadFailedTemplate("tournament.results.load_failed", actions.refreshResults)
                : nothing
        }
        ${bodyTemplate(results, actions)}
    `;
}
