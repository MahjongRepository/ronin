import { type TemplateResult, html, nothing, render } from "lit-html";

import { pageFailedView } from "@/app/page-failed";
import { formatDate, t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import {
    type TournamentLists,
    type TournamentRow,
    type TournamentsState,
    tournamentPath,
} from "@/tournaments/state";

export interface TournamentsActions {
    readonly openCreateDialog: () => void;
}

function gamesTemplate(tournament: TournamentRow): TemplateResult {
    if (tournament.playing === 0 && tournament.finished === 0) {
        return html`<span>${t("tournaments.row.no_games")}</span>`;
    }
    return html`${
        tournament.playing > 0
            ? html`<span class="lobby-tournament-live"
                  >${t("current_games.count", { count: tournament.playing })}</span
              >`
            : nothing
    }${
        tournament.finished > 0
            ? html`<span>${t("tournaments.row.finished", { count: tournament.finished })}</span>`
            : nothing
    }`;
}

function rowTemplate(tournament: TournamentRow, isOwn: boolean): TemplateResult {
    return html`<li>
        <a href=${tournamentPath(tournament.id)}>
            <span class="lobby-tournament-title">
                <span class="lobby-tournament-name">${tournament.name}</span>
                ${isOwn ? html`<span class="lobby-tournament-own">${t("tournaments.row.own")}</span>` : nothing}
            </span>
            <span class="lobby-tournament-meta">
                ${
                    tournament.finishedAt === null
                        ? nothing
                        : html`<span class="lobby-tournament-ended">${t("tournaments.row.ended")}</span>`
                }
                ${gamesTemplate(tournament)}
                <time datetime=${tournament.createdAt.toISOString()}>${formatDate(tournament.createdAt)}</time>
            </span>
        </a>
    </li>`;
}

function listTemplate({ others, own }: TournamentLists): TemplateResult {
    if (own.length === 0 && others.length === 0) {
        return html`<div class="lobby-empty lobby-empty--boxed">
            <p class="lobby-empty-title">${t("tournaments.empty")}</p>
        </div>`;
    }
    return html`<ul class="lobby-tournament-list">
        ${own.map((tournament) => rowTemplate(tournament, true))}
        ${others.map((tournament) => rowTemplate(tournament, false))}
    </ul>`;
}

function tournamentsTemplate(state: TournamentsState, actions: TournamentsActions): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    return html`<section class="lobby-section lobby-tournaments">
        <div class="lobby-section-header">
            <h2>${t("tournaments.title")}</h2>
            ${
                state.lists?.canCreate
                    ? html`<button type="button" class="secondary lobby-tournaments-create" aria-haspopup="dialog" @click=${actions.openCreateDialog}>
                          ${t("tournaments.create")}
                      </button>`
                    : nothing
            }
        </div>
        ${state.lists ? listTemplate(state.lists) : listLoadingTemplate("compact-rows", 3)}
    </section>`;
}

export function renderTournaments(
    host: HTMLElement,
    state: TournamentsState,
    actions: TournamentsActions,
): void {
    document.title = t("page.title.with_page", { page: t("nav.tournaments") });
    render(tournamentsTemplate(state, actions), host);
}
