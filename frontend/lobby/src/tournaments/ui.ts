import { type TemplateResult, html, nothing, render } from "lit-html";

import { pageFailedView } from "@/app/page-failed";
import { type MessageKey, formatDate, formatZonedDateTime, t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import {
    type ListedTournament,
    type TournamentLists,
    type TournamentRow,
    type TournamentsState,
    groupTournaments,
    tournamentPath,
} from "@/tournaments/state";

export interface TournamentsActions {
    readonly openCreateDialog: () => void;
}

function hasGames(tournament: TournamentRow): boolean {
    return tournament.playing > 0 || tournament.finished > 0;
}

function gamesTemplate(tournament: TournamentRow): TemplateResult {
    if (!hasGames(tournament)) {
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

function startedMetaTemplate(tournament: TournamentRow): TemplateResult {
    const date = tournament.startsAt ?? tournament.createdAt;
    return html`${
        tournament.finishedAt === null
            ? nothing
            : html`<span class="lobby-tournament-ended">${t("tournaments.row.ended")}</span>`
    }
    ${gamesTemplate(tournament)}
    <time datetime=${date.toISOString()}>${formatDate(date)}</time>`;
}

function upcomingMetaTemplate(tournament: TournamentRow, startsAt: Date): TemplateResult {
    return html`${hasGames(tournament) ? gamesTemplate(tournament) : nothing}
    <time class="lobby-tournament-start" datetime=${startsAt.toISOString()}
        >${t("tournament.starts_on", { date: formatZonedDateTime(startsAt) })}</time
    >`;
}

function rowTemplate(tournament: ListedTournament, isInUpcoming: boolean): TemplateResult {
    const { isOwn, startsAt } = tournament;
    return html`<li>
        <a href=${tournamentPath(tournament.id)}>
            <span class="lobby-tournament-title">
                <span class="lobby-tournament-name">${tournament.name}</span>
                ${isOwn ? html`<span class="lobby-tournament-own">${t("tournaments.row.own")}</span>` : nothing}
            </span>
            <span class="lobby-tournament-meta">
                ${
                    isInUpcoming && startsAt !== null
                        ? upcomingMetaTemplate(tournament, startsAt)
                        : startedMetaTemplate(tournament)
                }
            </span>
        </a>
    </li>`;
}

function rowsTemplate(rows: readonly ListedTournament[], areUpcoming = false): TemplateResult {
    return html`<ul class="lobby-tournament-list">
        ${rows.map((tournament) => rowTemplate(tournament, areUpcoming))}
    </ul>`;
}

function groupHeadingTemplate(key: MessageKey): TemplateResult {
    return html`<h3 class="lobby-tournament-group">${t(key)}</h3>`;
}

function listTemplate(lists: TournamentLists): TemplateResult {
    const { started, upcoming } = groupTournaments(lists);
    if (started.length === 0 && upcoming.length === 0) {
        return html`<div class="lobby-empty lobby-empty--boxed">
            <p class="lobby-empty-title">${t("tournaments.empty")}</p>
        </div>`;
    }
    if (upcoming.length === 0) {
        return rowsTemplate(started);
    }
    return html`
        ${groupHeadingTemplate("tournaments.group.upcoming")} ${rowsTemplate(upcoming, true)}
        ${
            started.length === 0
                ? nothing
                : html`${groupHeadingTemplate("tournaments.group.started")} ${rowsTemplate(started)}`
        }
    `;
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
